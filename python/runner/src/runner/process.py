"""A harness that is a program: started, read line by line, and stopped with all it started."""

import ctypes
import json
import os
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Iterable, Iterator, Mapping, Sequence
from pathlib import Path
from typing import Any

_PR_SET_CHILD_SUBREAPER = 36
_SECONDS_TO_END = 3.0
"""How long a harness gets to end by itself. Well inside the grace period of a container."""


class HarnessProcess:
    """Runs one program. Whatever way it ends, nothing it started is left running."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stopped = False
        self._process: subprocess.Popen[bytes] | None = None

    @property
    def exit_status(self) -> int | None:
        """Its exit code, or minus the number of the signal that ended it. None if it never ran."""
        return self._process.returncode if self._process else None

    def lines(
        self, command: Sequence[str], *, env: Mapping[str, str], cwd: Path, stdin: str
    ) -> Iterator[bytes]:
        """Starts it and yields each line of its standard output, until it has ended."""
        # A process whose parent has ended then becomes a child of this one, so none is lost.
        ctypes.CDLL(None).prctl(_PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0)
        with self._lock:
            if self._stopped:
                return
            process = self._process = subprocess.Popen(  # noqa: S603
                command, env=env, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE
            )
        # What it started may hold the output open after it has ended, so this does not wait for it.
        watcher = threading.Thread(target=_end_all_after, args=[process])
        watcher.start()
        assert process.stdin  # noqa: S101
        assert process.stdout  # noqa: S101
        try:
            process.stdin.write(stdin.encode())
            process.stdin.close()
        except BrokenPipeError:
            pass  # It ended before it read its input. Its exit status says more.
        yield from process.stdout
        watcher.join()

    def stop(self) -> None:
        """Asks it to end, then ends it. Returns when it has."""
        with self._lock:
            self._stopped = True
            process = self._process
        if not process:
            return
        process.terminate()
        try:
            process.wait(_SECONDS_TO_END)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def read_json_lines(lines: Iterable[bytes]) -> Iterator[dict[str, Any]]:
    """The object on each line. A line that holds none, such as half of one, goes to the log."""
    for line in lines:
        try:
            value = json.loads(line)
        except ValueError:
            value = None
        if not isinstance(value, dict):
            print("Not a JSON object:", line, file=sys.stderr)
            continue
        if b"\\ud" in line.lower():
            # Half of a character, left where a harness cut a text short, cannot be printed again.
            text = json.dumps(value, ensure_ascii=False)
            value = json.loads(text.encode("utf-16", "surrogatepass").decode("utf-16", "replace"))
        yield value


def _end_all_after(process: subprocess.Popen[bytes]) -> None:
    process.wait()
    while descendants := _descendants(os.getpid()):
        for pid in descendants:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                continue
        # Ended children stay listed until they are waited for.
        try:
            while os.waitpid(-1, os.WNOHANG)[0]:
                pass
        except ChildProcessError:
            return
        time.sleep(0.01)


def _descendants(ancestor: int) -> set[int]:
    parents: dict[int, int] = {}
    for stat in Path("/proc").glob("[0-9]*/stat"):
        try:
            text = stat.read_text()
        except OSError:
            continue  # It has just ended.
        # The program's name is in brackets and may hold anything, spaces and brackets included.
        parents[int(stat.parent.name)] = int(text[text.rindex(")") + 1 :].split()[1])
    found = {ancestor}
    while more := {pid for pid, parent in parents.items() if parent in found} - found:
        found |= more
    return found - {ancestor}
