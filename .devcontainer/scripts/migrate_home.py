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
CONFLICT = ".rush-home-migration-conflicts"
DONE = ".rush-home-migration-complete"
CHANNELS = (".vscode-server", ".vscode-server-insiders")
WORKTREES = ("rush-delivery-beta32-review", "rd-large-check", "rd-baseline", "rd-freeze")
# Exclude by known purpose, never by generic names like .lock, .cache or *.db.
SKIP = {
    "rd-rebuild-backup-20261212-2021", ".npm/_cacache", ".npm/_logs",
    ".cache/pip", ".codex/.tmp", ".codex/tmp", ".codex/ipc", ".codex/thread-writer-locks",
    ".codex/.sqlite-maintenance.lock", ".codex/auth.lock", ".codex/auth.json.lock",
    *(f".devcontainer/.{name}Marker" for name in ("onCreateCommand", "postCreateCommand", "updateContentCommand")),
    *(f"{ch}/{name}" for ch in CHANNELS for name in ("bin", "extensionsCache", "data/logs", "data/CachedProfilesData")),
}


class Refused(Exception):
    pass


def require(value, message):
    if not value:
        raise Refused(message)


def excluded(rel):
    if rel.as_posix() in SKIP:
        return True
    return (len(rel.parts) == 4 and rel.parts[0] in CHANNELS and rel.parts[1:3] == ("data", "Machine")
            and rel.name.startswith((".connection-token-", ".devport-")))


def link_value(path):
    target = Path(os.readlink(path))
    return str(NEW / target.relative_to(OLD)) if target.is_relative_to(OLD) else os.readlink(path)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").digest()


@dataclass
class Item:
    rel: Path
    out: Path
    kind: str
    mode: int
    size: int


def plan(old, new):
    require(old.is_dir() and new.is_dir() and not old.samefile(new), "Expected distinct homes.")
    for reserved in (STAGE, CONFLICT, DONE):
        require(not any(os.path.lexists(root / reserved) for root in (old, new)),
                "Existing migration marker or conflict area: inspect both homes before retrying.")
    items, skipped, conflicts = [], Counter(), []

    def walk(rel, diverted=False, absent=False):
        src, dst = old / rel, new / rel
        info = src.lstat()
        if excluded(rel) or stat.S_ISSOCK(info.st_mode) or stat.S_ISFIFO(info.st_mode):
            skipped[str(rel)] += 1
            return
        kind = next((name for check, name in ((stat.S_ISDIR, "dir"), (stat.S_ISREG, "file"), (stat.S_ISLNK, "link"))
                     if check(info.st_mode)), None)
        require(kind, "Unexpected device or unsupported special file: " + ascii(str(rel)))
        # New files are private. Preserve owner access/execute, never setuid or promote group access.
        mode = stat.S_IMODE(info.st_mode) & 0o700
        exists = not (absent or diverted) and os.path.lexists(dst)
        if exists:
            dest_mode = dst.lstat().st_mode
            # Keep complete application profiles together; never mix two databases or extension indexes.
            protected = str(rel) in (*CHANNELS, ".codex", ".oh-my-zsh", "worktrees", ".local/opt/dagger-beta32",
                                     ".ssh", ".gnupg", ".config/gh", ".docker")
            if not protected and kind == "dir" and stat.S_ISDIR(dest_mode):
                for child in sorted(src.iterdir()):
                    walk(rel / child.name)
                return
            if (not protected and kind == "file" and stat.S_ISREG(dest_mode)
                    and stat.S_IMODE(dest_mode) == mode and info.st_size == dst.stat().st_size
                    and digest(src) == digest(dst)):
                return
            if not protected and kind == "link" and stat.S_ISLNK(dest_mode) and link_value(src) == os.readlink(dst):
                return
            conflicts.append(str(rel))
            diverted = True
        out = Path(CONFLICT) / rel if diverted else rel
        items.append(Item(rel, out, kind, mode, info.st_size if kind == "file" else 0))
        if kind == "dir":
            for child in sorted(src.iterdir()):
                walk(rel / child.name, diverted, absent=True)

    for child in sorted(old.iterdir()):
        walk(Path(child.name))
    return items, skipped, conflicts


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
    items, skipped, conflicts = plan(old, new)
    sizes = Counter()
    for i in items:
        sizes[i.rel.parts[0]] += i.size
    print("Selected top-level entries (regular-file bytes before path updates):")
    for name, size in sizes.items():
        print(ascii(name), size)
    for reason, paths in (("Excluded", skipped), ("Old version goes to private conflict area", conflicts)):
        for p in paths:
            print(reason + ":", ascii(p))
    if not apply:
        print("Preview only. Neither home was changed.")
        return
    require(sum(sizes.values()) < shutil.disk_usage(new).free, "Insufficient free space on destination.")
    stage = new / STAGE
    stage.mkdir(mode=0o700)
    # A failure leaves this marker/staging directory in place; no unattended retry.
    for i in items:
        src, dst = old / i.rel, stage / i.out
        dst.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if i.kind == "dir":
            dst.mkdir(mode=0o700)
        elif i.kind == "link":
            dst.symlink_to(link_value(src))
        else:
            shutil.copyfile(src, dst)
            require(digest(src) == digest(dst), "Copied file failed byte verification.")
            info = src.stat()
            os.utime(dst, ns=(info.st_atime_ns, info.st_mtime_ns))
    for i in items:
        if len(i.rel.parts) == 1 and str(i.rel) in (*CHANNELS, ".codex"):
            require(i.kind == "dir", "Expected an ordinary application profile directory.")
            relocate(stage / i.out, str(i.rel))
    for i in reversed(items):
        if i.kind != "link":
            path = stage / i.out
            # Closing the staged SQLite connection may checkpoint and remove its sidecars.
            if (i.rel in (Path(".codex/state_5.sqlite-wal"), Path(".codex/state_5.sqlite-shm"),
                          Path(".codex/state_5.sqlite-journal")) and not path.exists()):
                continue
            path.chmod(i.mode)

    def publish(src, dst):
        if not os.path.lexists(dst):
            src.rename(dst)
            return
        # Both homes remain offline. Only merge staging scaffolding into existing real dirs.
        require(not dst.is_symlink() and dst.is_dir() and not src.is_symlink() and src.is_dir(),
                "Unexpected destination collision during publication.")
        for child in sorted(src.iterdir()):
            publish(child, dst / child.name)
        src.rmdir()

    for child in sorted(stage.iterdir()):
        publish(child, new / child.name)
    (new / DONE).touch(mode=0o600, exist_ok=False)
    stage.rmdir()
    print(f"Copied and verified selected profile; {len(conflicts)} conflict(s). Keep the original volume.")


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
