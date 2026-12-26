"""One trial from its spec to its exit code: the part that is the same for every harness."""

import signal
import sys
import threading
import traceback
from datetime import UTC, datetime
from pathlib import Path
from types import FrameType

from contracts import (
    ErrorEvent,
    ExitCode,
    HarnessManifest,
    LimitReached,
    SessionEnded,
    SessionStarted,
    TrialOutput,
    TrialSpec,
    WorkspacePath,
)
from runner.adapter import (
    BudgetReached,
    Failed,
    Finished,
    HarnessAdapter,
    Report,
    SessionEvent,
    Usage,
)
from runner.workspace import Workspace

CANCELLED = 128 + signal.SIGTERM
"""The exit code after a stop signal, as for any program that one ends. Not a harness error: the
trial was stopped from outside, and whoever stopped it knows why."""

_CONTAINER_FAULT = 1
_SESSION = 1


class Trial:
    def __init__(self, manifest: HarnessManifest, adapter: HarnessAdapter, spec: TrialSpec) -> None:
        self._manifest = manifest
        self._adapter = adapter
        self._spec = spec
        self._cancelled = threading.Event()

    def cancel_on_stop_signal(self) -> None:
        def cancel(_signal: int, _frame: FrameType | None) -> None:
            self._cancelled.set()
            # In a thread of its own, so the harness's last output is still read while it ends.
            threading.Thread(target=self._adapter.cancel).start()

        signal.signal(signal.SIGTERM, cancel)
        signal.signal(signal.SIGINT, cancel)

    def run(self, home: Path, workspace: Path, output_file: Path) -> int:
        """Prints every event, writes the output and returns the exit code."""
        files = Workspace(workspace, self._spec.starting_files)
        report = self._run_session(home, workspace, files)
        ending = report.ending
        try:
            self._save_output(files, output_file)
            self._adapter.clean_up()
        except Exception as error:
            if isinstance(ending, Finished):
                ending = _failure(error, "saving the output")
        return self._end(ending, report.usage)

    def _run_session(self, home: Path, workspace: Path, files: Workspace) -> Report:
        version, problem = self._manifest.version, None
        try:
            files.write_starting_files()
            version = self._adapter.prepare(self._spec, home, workspace)
        except Exception as error:
            problem = _failure(error, "preparing the harness")
        _print(
            SessionStarted(
                type="session_started",
                time=now(),
                session=_SESSION,
                harness_version=version,
                settings=self._spec.settings,
            )
        )
        if not problem:
            try:
                for event in self._adapter.run_session(self._spec.question):
                    _print(event)
                return self._adapter.report()
            except Exception as error:
                problem = _failure(error, "the adapter")
                self._adapter.cancel()
        return Report(problem, Usage(steps=0, input_tokens=0, output_tokens=0))

    def _save_output(self, files: Workspace, output_file: Path) -> None:
        output = TrialOutput(
            final_answer=self._adapter.collect(),
            changed_files=files.changed_files(),
            removed_files=[WorkspacePath(path) for path in files.removed_files()],
        )
        try:
            output_file.write_text(output.model_dump_json())
        except OSError:
            # Half an output would read as a whole one that is broken.
            output_file.unlink(missing_ok=True)
            raise

    def _end(self, ending: Finished | BudgetReached | Failed, usage: Usage) -> int:
        match ending:
            case Finished():
                reason, code = "finished", ExitCode.finished
            case Failed() if self._cancelled.is_set():
                # Whatever failed, failed because the harness was being stopped.
                reason, code = "cancelled", CANCELLED
            case BudgetReached(limit):
                reason, code = "limit_reached", ExitCode.budget_reached
                budgets = {"steps": self._spec.step_budget, "tokens": self._spec.token_budget}
                _print(
                    LimitReached(
                        type="limit_reached",
                        time=now(),
                        limit=limit,
                        value=budgets[limit],
                        step=usage.steps,
                    )
                )
            case Failed(fault, where, message):
                reason = "error"
                code = _CONTAINER_FAULT if fault == "container" else ExitCode.harness_error
                _print(
                    ErrorEvent(type="error", time=now(), fault=fault, where=where, message=message)
                )
        _print(SessionEnded(type="session_ended", time=now(), session=_SESSION, reason=reason))
        return code


def now() -> str:
    """The time as every trace event has it."""
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _failure(error: Exception, where: str) -> Failed:
    traceback.print_exception(error)
    # The system refused something, such as a write to a full disk. Anything else is a harness's.
    fault = "container" if isinstance(error, OSError) else "harness"
    return Failed(fault, where, str(error) or type(error).__name__)


def _print(event: SessionEvent | SessionStarted | SessionEnded | LimitReached | ErrorEvent) -> None:
    sys.stdout.write(event.model_dump_json() + "\n")
    sys.stdout.flush()
