import contextlib
import io
import json
import os
from pathlib import Path
import socket
import sqlite3
import stat
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from migrate_home import CHANNELS, CONFLICT, DONE, STAGE, Refused, migrate


class Migration(unittest.TestCase):
    def setUp(self):
        area = tempfile.TemporaryDirectory()
        self.addCleanup(area.cleanup)
        self.old = Path(area.name) / "old"
        self.new = Path(area.name) / "new"
        self.old.mkdir()
        self.new.mkdir()
        self.secret = b"private-fixture-content"
        mask = os.umask(0o077)
        self.addCleanup(os.umask, mask)

    def write(self, name, data=None, mode=0o600, new=False):
        path = (self.new if new else self.old) / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(self.secret if data is None else data)
        path.chmod(mode)
        return path

    def run_copy(self, apply=True):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            migrate(self.old, self.new, apply)
        self.assertNotIn(self.secret.decode(), output.getvalue())
        return output.getvalue()

    def test_preview_and_copy(self):
        names = [".ssh/id_dev", ".config/gh/hosts.yml", ".gnupg/private-keys-v1.d/key",
                 ".codex/auth.json", ".unknown/cache/file", "document", "project/lock",
                 ".vscode-server/data/User/workspaceStorage/example/state.vscdb"]
        for name in names:
            self.write(name, mode=0o644)
        self.write("bin/tool", mode=0o755)
        self.write(".npm/_cacache/file")
        self.write("rd-rebuild-backup-20261212-2021/archive")
        self.write(".vscode-server/data/Machine/.connection-token-fixture")
        os.mkfifo(self.old / "fifo")
        with socket.socket(socket.AF_UNIX) as sock:
            sock.bind(str(self.old / "agent"))
            self.assertIn("Preview only", self.run_copy(False))
            self.assertEqual(list(self.new.iterdir()), [])
            self.run_copy()
        for name in names:
            self.assertEqual((self.new / name).read_bytes(), self.secret)
            self.assertEqual(stat.S_IMODE((self.new / name).stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE((self.new / "bin/tool").stat().st_mode), 0o700)
        for name in ("agent", "fifo", ".npm/_cacache", "rd-rebuild-backup-20261212-2021",
                     ".vscode-server/data/Machine/.connection-token-fixture"):
            self.assertFalse((self.new / name).exists())
        self.assertTrue((self.new / DONE).exists())
        with self.assertRaises(Refused):
            self.run_copy()

    def test_conflicts_and_links(self):
        for name in (".bashrc", "worktrees/beta/file", ".local/opt/dagger-beta32/bin/dagger", ".ssh/key"):
            self.write(name, b"old")
            self.write(name, b"new", new=True)
        self.write("dir/unknown")
        self.write("same", b"identical")
        self.write("same", b"identical", new=True)
        outside = self.old.parent / "outside"
        outside.mkdir()
        (self.new / "dir").symlink_to(outside)
        (self.old / "abs").symlink_to("/root/bin/test")
        (self.old / "rel").symlink_to("../nowhere")
        self.run_copy()
        self.assertFalse(list(outside.iterdir()))
        for name in (".bashrc", "worktrees/beta/file", ".local/opt/dagger-beta32/bin/dagger", ".ssh/key"):
            self.assertEqual((self.new / name).read_bytes(), b"new")
            self.assertEqual((self.new / CONFLICT / name).read_bytes(), b"old")
        self.assertFalse((self.new / CONFLICT / "same").exists())
        self.assertEqual(os.readlink(self.new / "abs"), "/home/node/bin/test")
        self.assertEqual(os.readlink(self.new / "rel"), "../nowhere")

    def test_offline_wal_and_both_extension_indexes(self):
        rollout = ".codex/sessions/example.jsonl"
        self.write(rollout, b'{"history":"/root"}')
        db = sqlite3.connect(self.old / ".codex/state_5.sqlite")
        self.addCleanup(db.close)
        db.executescript("pragma journal_mode=wal; create table threads(id, rollout_path, cwd);"
                         "create table extra_table(opaque); insert into extra_table values(42);")
        db.execute("insert into threads values(1,?,?)", ("/root/" + rollout, "/tmp/rd-baseline/pkg"))
        db.commit()
        for channel in CHANNELS:
            self.write(channel + "/extensions/example-1/package.json")
            self.write(channel + "/extensions/extensions.json", json.dumps([{"relativeLocation": "example-1",
                "location": {"path": "/root/" + channel + "/extensions/example-1", "scheme": "file"}}]).encode())
        self.run_copy()
        with contextlib.closing(sqlite3.connect(self.new / ".codex/state_5.sqlite")) as migrated:
            self.assertEqual(migrated.execute("select * from threads").fetchone(),
                             (1, "/home/node/" + rollout, "/home/node/worktrees/rd-baseline/pkg"))
            self.assertEqual(migrated.execute("select * from extra_table").fetchone(), (42,))
        self.assertEqual(db.execute("select rollout_path from threads").fetchone(), ("/root/" + rollout,))
        self.assertEqual((self.new / rollout).read_bytes(), (self.old / rollout).read_bytes())
        for ch in CHANNELS:
            self.assertEqual(json.loads((self.new / ch / "extensions/extensions.json").read_text())[0]["location"]["path"],
                             "/home/node/" + ch + "/extensions/example-1")

    def test_invalid_index_never_publishes(self):
        self.write(".ssh/key")
        self.write(".vscode-server/extensions/extensions.json", b"invalid")
        with self.assertRaises(ValueError):
            self.run_copy()
        self.assertTrue((self.new / STAGE).is_dir())
        self.assertFalse((self.new / ".ssh").exists())
        with self.assertRaises(Refused):
            self.run_copy()


if __name__ == "__main__":
    unittest.main()
