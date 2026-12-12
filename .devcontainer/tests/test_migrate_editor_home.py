import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from migrate_editor_home import CHANNELS, Refused, migrate


class Migration(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.old = Path(tmp.name) / "old"
        self.new = Path(tmp.name) / "new"
        self.new.mkdir()
        self.codex = self.old / ".codex"
        for folder in ("sessions/2026/12", "archived_sessions"):
            self.write(f".codex/{folder}/rollout-1.jsonl", b'{"chat":"historic /root"}\n')
        self.write(".codex/session_index.jsonl")
        self.write(".codex/auth.json")
        self.write(".codex/config.toml")
        self.write(".codex/logs_2.sqlite")
        # Leave committed rows in WAL, not checkpointed into the main DB.
        self.db = sqlite3.connect(self.codex / "state_5.sqlite")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            pragma journal_mode=wal;
            create table threads(id integer primary key, rollout_path text, cwd text);
            insert into threads values(1,'/root/.codex/sessions/2026/12/rollout-1.jsonl','/workspace');
            insert into threads values(2,'/root/.codex/archived_sessions/rollout-1.jsonl','/tmp/rd-baseline/sub');
            create table remote_control_enrollments(secret text);
            insert into remote_control_enrollments values('not-to-copy');
        """)
        with closing(sqlite3.connect(self.codex / "thread_history_1.sqlite")) as db:
            db.executescript("create table thread_turns(id); create table thread_items(id); insert into thread_items values(42);")
        for ch in CHANNELS:
            self.write(f"{ch}/data/Machine/settings.json", b'{"editor.tabSize":2}')
            self.write(f"{ch}/data/Machine/.connection-token")
            self.write(f"{ch}/data/User/globalStorage/state.vscdb")
            self.write(f"{ch}/extensions/example.tool-1/bin/tool", b"fixture", 0o755)
            self.write(f"{ch}/extensions/obsolete.tool-1/file")
            self.write(f"{ch}/extensions/extensions.json", json.dumps([{
                "relativeLocation": "example.tool-1", "location": {
                    "path": f"/root/{ch}/extensions/example.tool-1", "scheme": "file"}
            }]).encode())
        (self.new / "worktrees").mkdir()

    def write(self, name, data=b'private-fixture', mode=0o600):
        path = self.old / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        path.chmod(mode)

    def test_wal_relocation_and_allowlist(self):
        self.assertEqual(migrate(self.old, self.new), (2, 2))
        dst = self.new / ".codex"
        self.assertEqual((dst / "sessions/2026/12/rollout-1.jsonl").read_bytes(),
                         (self.codex / "sessions/2026/12/rollout-1.jsonl").read_bytes())
        with closing(sqlite3.connect(dst / "state_5.sqlite")) as db:
            self.assertEqual(db.execute("select rollout_path,cwd from threads order by id").fetchall(), [
                ("/home/node/.codex/sessions/2026/12/rollout-1.jsonl", "/workspace"),
                ("/home/node/.codex/archived_sessions/rollout-1.jsonl", "/home/node/worktrees/rd-baseline/sub")])
            self.assertFalse(db.execute("select * from remote_control_enrollments").fetchall())
        with closing(sqlite3.connect(dst / "thread_history_1.sqlite")) as db:
            self.assertEqual(db.execute("select * from thread_items").fetchall(), [(42,)])
        self.assertEqual(self.db.execute("select cwd from threads where id=2").fetchone(), ("/tmp/rd-baseline/sub",))
        self.assertEqual({p.name for p in dst.iterdir()}, {"sessions", "archived_sessions", "session_index.jsonl",
                                                           "thread_history_1.sqlite", "state_5.sqlite"})
        for ch in CHANNELS:
            base = self.new / ch
            self.assertTrue((base / "data/Machine/settings.json").is_file())
            self.assertFalse((base / "data/Machine/.connection-token").exists())
            self.assertFalse((base / "data/User/globalStorage").exists())
            self.assertFalse((base / "extensions/obsolete.tool-1").exists())
            self.assertTrue(os.access(base / "extensions/example.tool-1/bin/tool", os.X_OK))
            self.assertEqual(json.loads((base / "extensions/extensions.json").read_bytes())[0]["location"]["path"],
                             f"/home/node/{ch}/extensions/example.tool-1")
        with self.assertRaises(Refused):
            migrate(self.old, self.new)

    def test_orphan_thread_fails_before_publication(self):
        (self.codex / "archived_sessions/rollout-1.jsonl").unlink()
        with self.assertRaises(Refused):
            migrate(self.old, self.new)
        self.assertEqual(list(self.new.iterdir()), [self.new / "worktrees"])

    def test_refuses_link_and_destination_conflict(self):
        (self.new / ".codex").symlink_to(self.old / "absent")
        with self.assertRaises(Refused):
            migrate(self.old, self.new)
        (self.new / ".codex").unlink()
        (self.old / CHANNELS[0] / "extensions/example.tool-1/link").symlink_to(self.codex / "auth.json")
        with self.assertRaises(Refused):
            migrate(self.old, self.new)
        self.assertEqual(list(self.new.iterdir()), [self.new / "worktrees"])


if __name__ == "__main__":
    unittest.main()
