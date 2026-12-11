"""Synthetic positive-ID check, independent of the client project and pytest."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

ids = (os.geteuid(), os.getegid())
with TemporaryDirectory(prefix="rd-python-") as directory:
    temp = Path(directory)
    if min(ids) <= 0:
        raise SystemExit("RD_PYTHON_TEMP_REFUSED_ROOT")
    file = temp / "probe"
    file.write_text("ok", encoding="utf-8")
    for entry in (temp, file):
        state = entry.stat()
        if (state.st_uid, state.st_gid) != ids:
            raise SystemExit("RD_PYTHON_TEMP_WRONG_OWNER")
    file.rename(temp / "renamed")
Path("python-identity.log").write_text(f"{ids[0]}:{ids[1]}\n", encoding="utf-8")
