"""Materialize text files in the isolated test container before starting the suite."""

import json
import os
from pathlib import Path

request = json.loads(Path("/input/check.json").read_bytes())
for file in request["files"]:
    path = Path(file["path"])
    if path.is_absolute() or ".." in path.parts:
        raise SystemExit(125)
    if file["content"] is None:
        continue
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(file["content"], encoding="utf-8")
os.dup2(1, 2)
os.execl("/bin/sh", "sh", "-c", request["command"] + "\nstatus=$?; echo; exit $status")  # noqa: S606
