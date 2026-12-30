"""A harness that is a program: started, read line by line, and stopped with all it started."""

import ctypes
import json
import os
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Generator, Iterable, Iterator, Mapping, Sequence
from contextlib import suppress
from pathlib import Path
from typing import Any

_PR_SET_CHILD_SUBREAPER = 36
_SECONDS_TO_END = 3.0
"""How long a harness gets to end by itself. Well inside the grace period of a container."""

_owns_children = False


def own_children() -> None:
    """Only the dedicated Linux runner can claim and reap every orphan in its container."""
    global _owns_children
    if sys.platform == "linux":
        ctypes.CDLL(None).prctl(_PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0)
        _owns_children = True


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
        self,
        command: Sequence[str],
        *,
        env: Mapping[str, str],
        cwd: Path,
        stdin: str,
        max_line_bytes: int | None = None,
        protocol: bool = False,
    ) -> Generator[bytes]:
        """Starts it and yields each line of its standard output, until it has ended."""
        # A host-side caller may have unrelated children. Stop only this process group.
        own_group = not _owns_children
        with self._lock:
            if self._stopped:
                return
            process = self._process = subprocess.Popen(  # noqa: S603
                command,
                env=env,
                cwd=cwd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL if protocol else None,
                start_new_session=own_group,
            )
        # What it started may hold the output open after it has ended, so this does not wait for it.
        watcher = threading.Thread(target=_end_all_after, args=[process, own_group])
        watcher.start()
        assert process.stdin  # noqa: S101
        assert process.stdout  # noqa: S101
        try:
            with suppress(BrokenPipeError), process.stdin:
                process.stdin.write(stdin.encode())
            with process.stdout:
                if max_line_bytes is None:
                    yield from process.stdout
                else:
                    while line := process.stdout.readline(max_line_bytes + 1):
                        if len(line) > max_line_bytes or not line.endswith(b"\n"):
                            raise ValueError("Invalid harness protocol line.")
                        yield line
            watcher.join()
        finally:
            # A parser may reject a frame before the program closes stdout.
            if watcher.is_alive():
                self.stop()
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


def _end_all_after(process: subprocess.Popen[bytes], own_group: bool) -> None:
    process.wait()
    # Release inherited pipes, including on development hosts without /proc.
    if own_group:
        with suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)
        return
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
