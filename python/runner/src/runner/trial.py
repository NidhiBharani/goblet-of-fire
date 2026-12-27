"""One trial from its spec to its exit code: the part that is the same for every harness."""

import shutil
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
    MemoryLoaded,
    MemoryWritten,
    SessionEnded,
    SessionStarted,
    SkillOffered,
    SkillUsed,
    StartingFile,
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

_CONTAINER_FAULT = 1


class Trial:
    def __init__(self, manifest: HarnessManifest, adapter: HarnessAdapter, spec: TrialSpec) -> None:
        self._manifest = manifest
        self._session = 1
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
        steps = 0
        questions = [self._spec.question, *(q.root for q in self._spec.later_sessions)]
        for number, question in enumerate(questions, 1):
            self._session = number
            report = self._run_session(home, workspace, files, question)
            steps += report.usage.steps
            ending = report.ending
            last = (
                number == len(questions)
                or not isinstance(ending, Finished)
                or self._cancelled.is_set()
            )
            try:
                if last:
                    self._save_output(files, output_file)
                self._adapter.clean_up()
            except Exception as error:
                if isinstance(ending, Finished):
                    ending = _failure(error, "saving the output")
                last = True
            code = self._end(ending, steps)
            if last:
                return code
        raise RuntimeError("A trial needs a question")

    def _run_session(self, home: Path, workspace: Path, files: Workspace, question: str) -> Report:
        version, problem = self._manifest.version, None
        try:
            if self._session > 1:
                self._adapter = type(self._adapter)()
                reset_session(home, workspace)
            files.write_starting_files()
            version = self._adapter.prepare(
                self._spec.model_copy(update={"question": question, "later_sessions": []}),
                home,
                workspace,
            )
        except Exception as error:
            problem = _failure(error, "preparing the harness")
        _print(
            SessionStarted(
                type="session_started",
                time=now(),
                session=self._session,
                harness_version=version,
                settings=self._spec.settings,
            )
        )
        if not problem:
            try:
                for event in self._adapter.run_session(question):
                    if isinstance(event, (MemoryLoaded, MemoryWritten, SkillOffered, SkillUsed)):
                        event.session = self._session
                    if isinstance(event, MemoryWritten) and self._spec.memory.on:
                        memory = self._spec.memory.files
                        memory[:] = [f for f in memory if f.path != event.source]
                        if event.after is not None:
                            memory.append(StartingFile(path=event.source, content=event.after))
                    _print(event)
                return self._adapter.report()
            except Exception as error:
                problem = _failure(error, "the adapter")
                self._adapter.cancel()
        return Report(problem, Usage(steps=0, input_tokens=0, output_tokens=0))

    def _save_output(self, files: Workspace, output_file: Path) -> None:
        output = TrialOutput(
            memory_files=self._spec.memory.files if self._spec.memory.on else None,
            final_answer=self._adapter.collect(),
            changed_files=files.changed_files(),
            removed_files=[WorkspacePath(path) for path in files.removed_files()],
        )
        try:
            output_file.write_text(output.model_dump_json(exclude_unset=True))
        except OSError:
            # Half an output would read as a whole one that is broken.
            output_file.unlink(missing_ok=True)
            raise

    def _end(self, ending: Finished | BudgetReached | Failed, steps: int) -> int:
        match ending:
            case Finished():
                reason, code = "finished", ExitCode.finished
            case Failed() if self._cancelled.is_set():
                # Whatever failed, failed because the harness was being stopped.
                reason, code = "cancelled", ExitCode.cancelled
            case BudgetReached(limit):
                reason, code = "limit_reached", ExitCode.budget_reached
                budgets = {"steps": self._spec.step_budget, "tokens": self._spec.token_budget}
                _print(
                    LimitReached(
                        type="limit_reached",
                        time=now(),
                        limit=limit,
                        value=budgets[limit],
                        step=steps,
                    )
                )
            case Failed(fault, where, message):
                reason = "error"
                code = _CONTAINER_FAULT if fault == "container" else ExitCode.harness_error
                _print(
                    ErrorEvent(type="error", time=now(), fault=fault, where=where, message=message)
                )
        _print(SessionEnded(type="session_ended", time=now(), session=self._session, reason=reason))
        return code


def now() -> str:
    """The time as every trace event has it."""
    return as_time(datetime.now(UTC))


def as_time(moment: datetime) -> str:
    """A moment in UTC, written as every trace event has it."""
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _failure(error: Exception, where: str) -> Failed:
    traceback.print_exception(error)
    # The system refused something, such as a write to a full disk. Anything else is a harness's.
    fault = "container" if isinstance(error, OSError) else "harness"
    return Failed(fault, where, str(error) or type(error).__name__)


def _print(event: SessionEvent | SessionStarted | SessionEnded | LimitReached | ErrorEvent) -> None:
    sys.stdout.write(event.model_dump_json() + "\n")
    sys.stdout.flush()


def reset_session(home: Path, workspace: Path) -> None:
    for root in (workspace, home):
        for child in root.iterdir():
            if not child.is_symlink() and child.is_dir():
                shutil.rmtree(child)
            else:
                child.unlink()
    (home / "tmp").mkdir()
