"""Offline migration for the inspected December 2026 profile, not a Codex API."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
from contextlib import closing


class Refused(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Refused(reason)


CHANNELS = (".vscode-server", ".vscode-server-insiders")
WORKTREES = ("rush-delivery-beta32-review", "rd-large-check", "rd-baseline", "rd-freeze")
STATE = {"_sqlx_migrations", "threads", "thread_dynamic_tools", "thread_spawn_edges",
         "thread_sections", "projects", "project_roots", "thread_attachments",
         "thread_read_receipts", "session_model_ids"}
HISTORY = {"_sqlx_migrations", "thread_turns", "thread_items",
           "thread_history_projection_state", "thread_realtime_items"}


def checked(root, path):
    # Check every component, including dangling links. Both volumes must be offline.
    for parent in (path, *path.parents):
        if parent == root:
            return path
        require(not parent.is_symlink(), "Unexpected symlink in a selected path.")
    raise Refused("Path outside profile.")


def copy_file(root, source, dest):
    require(checked(root, source).is_file(), "Missing or nonregular profile file.")
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, dest)
    dest.chmod(0o700 if source.stat().st_mode & 0o111 else 0o600)
    with source.open("rb") as a, dest.open("rb") as b:
        require(hashlib.file_digest(a, "sha256").digest() == hashlib.file_digest(b, "sha256").digest(),
                "Copied file failed verification.")


def copy_tree(root, src, dest, suffixes=None):
    require(checked(root, src).is_dir(), "Selected profile directory is missing.")
    dest.mkdir(parents=True, exist_ok=True)
    count = 0
    for p in src.iterdir():
        checked(root, p)
        if p.is_dir():
            count += copy_tree(root, p, dest / p.name, suffixes)
        elif suffixes is None or p.suffix in suffixes:
            copy_file(root, p, dest / p.name)
            count += 1
    return count


def editor(old, stage, channel):
    base = old / channel
    if not checked(old, base).exists():
        return 0
    for name in ("data/Machine/settings.json", "data/User/settings.json", "data/User/keybindings.json"):
        if checked(old, base / name).exists():
            copy_file(old, base / name, stage / channel / name)
    snippets = Path("data/User/snippets")
    if checked(old, base / snippets).exists():
        copy_tree(old, base / snippets, stage / channel / snippets, {".json", ".code-snippets"})
    profiles = checked(old, base / "data/User/profiles")
    require(not profiles.exists(), "Named VS Code profiles require separate review.")
    src = base / "extensions"
    if not checked(old, src).exists():
        return 0
    entries = json.loads(checked(old, src / "extensions.json").read_bytes())
    require(isinstance(entries, list), "Unrecognized extension index.")
    dst = stage / channel / "extensions"
    dst.mkdir(parents=True, exist_ok=True)
    for entry in entries:
        name, loc = entry["relativeLocation"], entry["location"]
        require(isinstance(name, str) and name and name == Path(name).name and name not in (".", "..")
                and loc.get("scheme") == "file" and not loc.get("authority")
                and loc["path"] == f"/root/{channel}/extensions/{name}", "Unexpected extension location.")
        copy_tree(old, src / name, dst / name)
        loc["path"] = f"/home/node/{channel}/extensions/{name}"
        if "fsPath" in loc:
            loc["fsPath"] = loc["path"]
    (dst / "extensions.json").write_text(json.dumps(entries))
    return len(entries)


def database(srcdir, destdir, name, data_tables):
    with tempfile.TemporaryDirectory() as scratch:
        # Offline, no writers. SQLite can reconstruct shm and replay committed WAL
        # on private tmpfs even when the old volume is strictly read-only.
        local = Path(scratch) / name
        copy_file(srcdir, srcdir / name, local)
        wal = checked(srcdir, srcdir / (name + "-wal"))
        if wal.exists():
            copy_file(srcdir, wal, Path(scratch) / wal.name)
        with closing(sqlite3.connect(local)) as src, closing(sqlite3.connect(destdir / name)) as dst:
            copy_database(src, dst, name, data_tables, destdir)


def copy_database(src, dst, name, data_tables, destdir):
    schema = src.execute("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL "
                         "AND name NOT GLOB 'sqlite_*' ORDER BY rowid").fetchall()
    required = {"threads"} if name == "state_5.sqlite" else {"thread_turns", "thread_items"}
    require(required <= {table for kind, table, _ in schema if kind == "table"},
            "Unrecognized history schema.")
    for kind, table, ddl in schema:
        if kind != "table":
            continue
        dst.execute(ddl)
        if table in data_tables:
            # Only conversation and migration records; other tables retain schema only.
            rows = src.execute(f'SELECT * FROM "{table}"')
            dst.executemany(f'INSERT INTO "{table}" VALUES ({",".join("?" for _ in rows.description)})', rows)
    if name == "state_5.sqlite":
        for tid, path in dst.execute("SELECT id,rollout_path FROM threads").fetchall():
            rel = Path(path).relative_to("/root/.codex")
            require(rel.parts and rel.parts[0] in ("sessions", "archived_sessions")
                    and ".." not in rel.parts and (destdir / rel).is_file(), "Indexed conversation is missing.")
            dst.execute("UPDATE threads SET rollout_path=? WHERE id=?", (str(Path("/home/node/.codex") / rel), tid))
        for wt in WORKTREES:
            # Match a path component, not a similarly named checkout.
            before, after = f"/tmp/{wt}", f"/home/node/worktrees/{wt}"
            dst.execute("UPDATE threads SET cwd=? || substr(cwd,?) WHERE cwd=? OR instr(cwd,?)=1",
                        (after, len(before) + 1, before, before + "/"))
    for kind, _, ddl in schema:
        if kind != "table":
            dst.execute(ddl)
    dst.commit()
    require(dst.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
            and not dst.execute("PRAGMA foreign_key_check").fetchone(), "Copied chat database failed integrity checks.")


def migrate(old, new):
    names = (".codex", *CHANNELS)
    require(old.is_dir() and new.is_dir() and not old.samefile(new), "Expected distinct existing homes.")
    require(not any(os.path.lexists(new / n) for n in names), "Destination already has editor or Codex data; refusing to merge.")
    require(not any(new.glob(".editor-migration-*")), "An interrupted migration requires inspection.")
    with tempfile.TemporaryDirectory(prefix=".editor-migration-", dir=new) as tmp:
        stage = Path(tmp)
        ext = sum(editor(old, stage, channel) for channel in CHANNELS)
        src, dst = checked(old, old / ".codex"), stage / ".codex"
        count = copy_tree(old, src / "sessions", dst / "sessions", {".jsonl"})
        archived = checked(old, src / "archived_sessions")
        if archived.exists():
            count += copy_tree(old, archived, dst / archived.name, {".jsonl"})
        index = checked(old, src / "session_index.jsonl")
        if index.exists():
            copy_file(old, index, dst / index.name)
        # Do not silently drop a newly versioned history store.
        for pattern, name, tables in (("state_*.sqlite", "state_5.sqlite", STATE),
                                      ("thread_history_*.sqlite", "thread_history_1.sqlite", HISTORY)):
            require({p.name for p in src.glob(pattern)} == {name}, "Unsupported or missing Codex history store.")
            database(src, dst, name, tables)
        for name in names:
            if (stage / name).exists():
                (stage / name).rename(new / name)
    return count, ext


if __name__ == "__main__":
    os.umask(0o077)
    try:
        count, extensions = migrate(Path("/old"), Path("/new"))
        print(f"Copied and verified {count} conversation files and {extensions} installed extension entries.")
    except Refused as exc:
        sys.exit(str(exc))
    except Exception as exc:
        # An unexpected error can include private paths, SQL values or JSON text.
        sys.exit(f"Migration stopped ({type(exc).__name__}); retain both volumes and inspect offline.")
