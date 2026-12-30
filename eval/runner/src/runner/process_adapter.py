"""Harness protocol v1. One JSON request on stdin, typed JSON lines on stdout, then exit."""

import json
import os
import threading
from collections.abc import Generator, Iterator
from contextlib import closing
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, TypeAdapter, ValidationError

from contracts import HarnessManifest, TrialSpec
from runner.adapter import (
    BudgetReached,
    Failed,
    Finished,
    HarnessAdapter,
    Report,
    SessionEvent,
    Usage,
)
from runner.gateway import MODEL_CALL
from runner.process import HarnessProcess

_MAX_LINE = 20 * 1024 * 1024
_DESCRIBE_SECONDS = 10
# The orchestrator names the egress proxy in these, in both cases, when the network policy has one.
_PROXY = ("HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY")
_PASSED_ON = (
    *("PATH", "LANG", "LC_ALL", "HOME", "TMPDIR"),
    *_PROXY,
    *(name.lower() for name in _PROXY),
)


class _ProtocolError(ValueError):
    """Only static diagnostics may cross this boundary. Raw lines can contain the trial token."""


class _Wire(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)


class _Description(_Wire):
    type: Literal["description"]
    version: str = Field(min_length=1)


class _Counts(_Wire):
    steps: int = Field(ge=0)
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)


class _Result(_Wire):
    type: Literal["result"]
    ending: Literal["finished", "steps", "tokens", "harness", "provider"]
    answer: str | None
    usage: _Counts
    message: str | None = None

    def report(self) -> Report:
        usage = Usage(**self.usage.model_dump())
        match self.ending:
            case "finished":
                return Report(Finished(), usage)
            case "steps" | "tokens":
                return Report(BudgetReached(self.ending), usage)
            case "harness" | "provider":
                if not self.message or not self.message.strip():
                    raise _ProtocolError("A failed harness result requires a message.")
                where = MODEL_CALL if self.ending == "provider" else "the harness process"
                return Report(Failed(self.ending, where, self.message), usage)


_LINE = TypeAdapter[SessionEvent | _Result](SessionEvent | _Result)


def _contains_token(value: JsonValue, token: str) -> bool:
    match value:
        case str():
            return token in value
        case dict():
            return any(_contains_token(child, token) for child in value.values())
        case list():
            return any(_contains_token(child, token) for child in value)
        case _:
            return False


class ProcessAdapter(HarnessAdapter):
    def __init__(self, manifest: HarnessManifest, folder: Path) -> None:
        self._command = [arg.root for arg in manifest.command or []]
        self._versions = {manifest.version, *(v.root for v in manifest.other_versions)}
        self._folder = folder
        self._describe_process = HarnessProcess()
        self._session_process = HarnessProcess()
        self._cancelled = threading.Event()
        self._spec: TrialSpec | None = None
        self._answer: str | None = None
        self._report: Report | None = None

    def _request(
        self,
        process: HarnessProcess,
        body: dict[str, object],
        cwd: Path,
        timeout: int | None = None,
    ) -> Generator[bytes]:
        # The command comes from the installed image, never a task or workspace file.
        if not self._command or not Path(self._command[0]).is_absolute():
            raise _ProtocolError("The harness executable must have an absolute path.")
        env = {name: os.environ[name] for name in _PASSED_ON if name in os.environ}
        expired = threading.Event()

        def abort() -> None:
            expired.set()
            process.stop()

        # The orchestrator already times sessions, allowing for rate-limit waits.
        timer = threading.Timer(timeout, abort) if timeout is not None else None
        if timer:
            timer.start()
        try:
            yield from process.lines(
                self._command,
                env=env,
                cwd=cwd,
                stdin=json.dumps({"protocol": 1, **body}, ensure_ascii=False) + "\n",
                max_line_bytes=_MAX_LINE,
                protocol=True,
            )
        except OSError, ValueError:
            raise _ProtocolError("Unable to start or read the harness process.") from None
        finally:
            if timer:
                timer.cancel()
                timer.join()
        if expired.is_set():
            raise _ProtocolError("The harness process timed out.")
        if self._cancelled.is_set():
            raise _ProtocolError("The harness process was cancelled.")
        if process.exit_status != 0:
            raise _ProtocolError(f"The harness process ended with status {process.exit_status}.")

    def _installed_version(self) -> str:
        with closing(
            self._request(
                self._describe_process, {"op": "describe"}, self._folder, _DESCRIBE_SECONDS
            )
        ) as lines:
            line = next(lines, None)
            if line is None or next(lines, None) is not None:
                raise _ProtocolError("Expected one harness description.")
        try:
            info = _Description.model_validate_json(line)
        except ValidationError:
            raise _ProtocolError("Invalid harness description.") from None
        if info.version not in self._versions:
            raise _ProtocolError("The harness reported an undeclared version.")
        return info.version

    def prepare(self, spec: TrialSpec, home: Path, workspace: Path) -> str:
        version = self._installed_version()
        self._spec = spec
        self._home = home
        self._workspace = workspace
        return version

    def run_session(self, question: str) -> Iterator[SessionEvent]:
        if self._spec is None:
            raise _ProtocolError("Prepare the harness first.")
        spec = self._spec.model_copy(update={"question": question})
        request: dict[str, object] = {
            "op": "run",
            "spec": spec.model_dump(mode="json"),
            "home": str(self._home),
            "workspace": str(self._workspace),
        }
        result: _Result | None = None
        try:
            with closing(self._request(self._session_process, request, self._workspace)) as lines:
                for number, line in enumerate(lines, start=1):
                    if result is not None:
                        raise _ProtocolError("Unexpected output after the harness result.")
                    try:
                        item = _LINE.validate_json(line, strict=True)
                    except ValidationError:
                        raise _ProtocolError(f"Invalid harness event on line {number}.") from None
                    fields = item.model_dump(mode="json", exclude={"type", "ending"})
                    if _contains_token(fields, spec.trial_token):
                        raise _ProtocolError("Harness output contained the trial token.")
                    if isinstance(item, _Result):
                        result = item
                    else:
                        yield item
            if result is None:
                raise _ProtocolError("The harness did not return a result.")
            self._report = result.report()
            self._answer = result.answer
        except _ProtocolError as error:
            failure = Failed("harness", "the harness process", str(error))
            self._report = Report(failure, Usage(0, 0, 0))

    def cancel(self) -> None:
        self._cancelled.set()
        self._describe_process.stop()
        self._session_process.stop()

    def report(self) -> Report:
        if self._report is None:
            raise _ProtocolError("No harness report available.")
        return self._report

    def collect(self) -> str | None:
        return self._answer

    def clean_up(self) -> None:
        self.cancel()
        self._spec = None
