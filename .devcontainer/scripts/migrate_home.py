"""Offline root-to-node home migration for this checkout's two Podman volumes."""
from collections import Counter
from contextlib import closing
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import stat
import sys


OLD = Path("/root")
NEW = Path("/home/node")
STAGE = ".rush-home-migration-incomplete"
DONE = ".rush-home-migration-complete"
CHANNELS = (".vscode-server", ".vscode-server-insiders")
WORKTREES = ("rush-delivery-beta32-review", "rd-large-check", "rd-baseline", "rd-freeze")


class Refused(Exception):
    pass


def require(value, message):
    if not value:
        raise Refused(message)


def link_value(path):
    target = Path(os.readlink(path))
    return str(NEW / target.relative_to(OLD)) if target.is_relative_to(OLD) else os.readlink(path)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").digest()


@dataclass
class Item:
    rel: Path
    kind: str
    mode: int
    size: int


def plan(old, new):
    require(old.is_dir() and new.is_dir() and not old.samefile(new), "Expected distinct homes.")
    require(not any(new.iterdir()), "Destination is not empty. Refusing to hide or overwrite a profile; inspect both homes.")
    require(not any(os.path.lexists(old / reserved) for reserved in (STAGE, DONE)),
            "Source contains a reserved migration marker; inspect before retrying.")
    items, sockets = [], 0

    def walk(rel):
        nonlocal sockets
        src = old / rel
        info = src.lstat()
        if stat.S_ISSOCK(info.st_mode):
            sockets += 1
            return
        kind = next((name for check, name in ((stat.S_ISDIR, "dir"), (stat.S_ISREG, "file"),
                                              (stat.S_ISLNK, "link"), (stat.S_ISFIFO, "fifo"))
                     if check(info.st_mode)), None)
        require(kind, "Unexpected device or unsupported special file: " + ascii(str(rel)))
        # New files are private. Preserve owner access/execute, never setuid or promote group access.
        mode = stat.S_IMODE(info.st_mode) & 0o700
        items.append(Item(rel, kind, mode, info.st_size if kind == "file" else 0))
        if kind == "dir":
            for child in sorted(src.iterdir()):
                walk(rel / child.name)

    for child in sorted(old.iterdir()):
        walk(Path(child.name))
    return items, sockets


def safe_file(base, rel):
    """Do not open a file (including a SQLite sidecar) through a copied link."""
    require(not rel.is_absolute() and ".." not in rel.parts, "Unexpected index path.")
    path = base
    for part in rel.parts:
        path /= part
        require(not path.is_symlink(), "Refusing to edit a profile through a symlink.")
    return path


def relocate(profile, name):
    if name in CHANNELS:
        path = safe_file(profile, Path("extensions/extensions.json"))
        if not path.exists():
            return
        entries = json.loads(path.read_bytes())
        require(isinstance(entries, list), "Unexpected extension index.")
        for entry in entries:
            loc, rel = entry["location"], Path(entry["relativeLocation"])
            require(len(rel.parts) == 1 and rel.name != ".." and loc["scheme"] == "file"
                    and loc["path"] == str(OLD / name / "extensions" / rel)
                    and safe_file(profile, Path("extensions") / rel).is_dir(), "Unexpected extension location.")
            loc["path"] = str(NEW / name / "extensions" / rel)
            if "fsPath" in loc:
                loc["fsPath"] = loc["path"]
        path.write_text(json.dumps(entries))
        return
    dbname = "state_5.sqlite"
    stores = list(profile.glob("state_*.sqlite"))
    require(not stores or {p.name for p in stores} == {dbname}, "Unknown Codex state version.")
    if not stores:
        return
    path = safe_file(profile, Path(dbname))
    for suffix in ("-wal", "-shm", "-journal"):
        safe_file(profile, Path(dbname + suffix))
    # Open only the offline staged copy, including all WAL frames. Keep all tables.
    with closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        for tid, rollout in db.execute("SELECT id,rollout_path FROM threads").fetchall():
            rel = Path(rollout).relative_to(OLD / name)
            require(rel.parts and rel.parts[0] in ("sessions", "archived_sessions")
                    and safe_file(profile, rel).is_file(), "Missing indexed Codex conversation.")
            db.execute("UPDATE threads SET rollout_path=? WHERE id=?", (str(NEW / name / rel), tid))
        for before, after in [(str(OLD), str(NEW)), *((f"/tmp/{w}", str(NEW / "worktrees" / w)) for w in WORKTREES)]:
            db.execute("UPDATE threads SET cwd=? || substr(cwd,?) WHERE cwd=? OR instr(cwd,?)=1",
                       (after, len(before) + 1, before, before + "/"))
        db.commit()
        require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
                and not db.execute("PRAGMA foreign_key_check").fetchone(), "Codex state integrity check failed.")


def migrate(old, new, apply):
    items, sockets = plan(old, new)
    sizes = Counter()
    for i in items:
        sizes[i.rel.parts[0]] += i.size
    print("Selected top-level entries (regular-file bytes before path updates):")
    for name, size in sizes.items():
        print(ascii(name), size)
    print("Unix socket endpoints not copied:", sockets)
    if not apply:
        print("Preview only. Neither home was changed.")
        return
    require(sum(sizes.values()) < shutil.disk_usage(new).free, "Insufficient free space on destination.")
    new.chmod(0o700)
    stage = new / STAGE
    stage.mkdir(mode=0o700)
    # A failure leaves this marker/staging directory in place; no unattended retry.
    for i in items:
        src, dst = old / i.rel, stage / i.rel
        dst.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if i.kind == "dir":
            dst.mkdir(mode=0o700)
        elif i.kind == "link":
            dst.symlink_to(link_value(src))
        elif i.kind == "fifo":
            os.mkfifo(dst, 0o600)
        else:
            shutil.copyfile(src, dst)
            require(digest(src) == digest(dst), "Copied file failed byte verification.")
            info = src.stat()
            os.utime(dst, ns=(info.st_atime_ns, info.st_mtime_ns))
    for i in items:
        if len(i.rel.parts) == 1 and str(i.rel) in (*CHANNELS, ".codex"):
            require(i.kind == "dir", "Expected an ordinary application profile directory.")
            relocate(stage / i.rel, str(i.rel))
    for i in reversed(items):
        if i.kind != "link":
            path = stage / i.rel
            # Closing the staged SQLite connection may checkpoint and remove its sidecars.
            if (i.rel in (Path(".codex/state_5.sqlite-wal"), Path(".codex/state_5.sqlite-shm"),
                          Path(".codex/state_5.sqlite-journal")) and not path.exists()):
                continue
            path.chmod(i.mode)

    for child in sorted(stage.iterdir()):
        require(not os.path.lexists(new / child.name), "Unexpected destination collision during publication.")
        child.rename(new / child.name)
    (new / DONE).touch(mode=0o600, exist_ok=False)
    stage.rmdir()
    transcripts = sum(i.kind == "file" and i.rel.suffix == ".jsonl" and
                      i.rel.parts[:2] in ((".codex", "sessions"), (".codex", "archived_sessions")) for i in items)
    print(f"Copied and verified home, including {transcripts} Codex transcript files. "
          "Keep the original volume until editor history and worktrees are confirmed.")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        require(sys.argv[1:] in (["--dry-run"], ["--apply"]), "Expected --dry-run or --apply.")
        migrate(Path("/old"), Path("/new"), sys.argv[1] == "--apply")
    except Refused as exc:
        sys.exit(str(exc))
    except Exception as exc:
        # Do not print a traceback with private JSON, SQLite records or link targets.
        sys.exit(f"Migration stopped ({type(exc).__name__}). Keep both volumes; inspect offline before retrying.")
