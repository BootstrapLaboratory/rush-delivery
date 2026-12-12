import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class HostGuard(unittest.TestCase):
    def test_running_writer_in_either_volume_blocks_helper(self):
        wrapper = Path(__file__).resolve().parents[1] / "scripts/migrate-editor-home.sh"
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            for name, script in {
                "id": "echo 1001",
                "podman": '''
case "$1" in
    info) echo true;;
    volume) exit 0;;
    ps) if [ "$4" = "volume=$BUSY" ]; then echo fixture-id; fi;;
    *) exit 99;;
esac''',
            }.items():
                tool = path / name
                tool.write_text("#!/bin/sh\n" + script)
                tool.chmod(0o700)
            for volume in ("rush-delivery_devcontainer_home", "rush-delivery-dev-node-home"):
                result = subprocess.run(["bash", wrapper], capture_output=True, text=True,
                                        env={**os.environ, "PATH": tmp + ":" + os.environ["PATH"], "BUSY": volume})
                self.assertEqual(result.returncode, 1)
                self.assertIn("is in use", result.stderr)
                self.assertIn("fixture-id", result.stderr)
