"""One trial from its spec to its exit code: the part that is the same for every harness."""

import shutil
import signal
import sys
import threading
import traceback
from datetime import UTC, datetime
from pathlib import Path
from types import FrameType
from typing import Literal

from contracts import (
    ErrorEvent,
    ExitCode,
    HarnessManifest,
    LimitReached,
    MemoryLoaded,
    MemoryWritten,
    MessageEvent,
    OutputFile,
    SessionEnded,
    SessionStarted,
    SkillOffered,
    SkillUsed,
    StartingFile,
    StepDecision,
    StepOutput,
    TaskStepEnded,
    TaskStepInput,
    TaskStepStarted,
    TrialOutput,
    TrialSpec,
    WorkspacePath,
)
from contracts.base import Contract
from runner.adapter import (
    AdapterFactory,
    BudgetReached,
    Failed,
    Finished,
    Report,
    Usage,
)
from runner.workspace import Workspace

_CONTAINER_FAULT = 1


class Trial:
    def __init__(
        self, manifest: HarnessManifest, make_adapter: AdapterFactory, spec: TrialSpec
    ) -> None:
        self._manifest = manifest
        self._session: int = 1
        self._make_adapter = make_adapter
        self._adapter = make_adapter()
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
        calls = 0
        step = self._spec.task_step
        turn = 1
        while True:
            self._before: list[StartingFile] = []
            self._omitted: list[OutputFile] = []
            report = self._run_session(home, workspace, files, step, turn)
            calls += report.usage.steps
            ending = report.ending
            try:
                self._adapter.clean_up()
                self._save_output(files, output_file, step, ending)
            except Exception as error:
                if isinstance(ending, Finished):
                    ending = _failure(error, "saving the output")
            # No harness process is running now. Discard anything it left at the
            # mailbox path before announcing that this step is ready to grade.
            mailbox = home / f"decision-{step.position}.json" if step else None
            if mailbox:
                mailbox.unlink(missing_ok=True)
            code, reason = self._end(ending, calls, step)
            following: TaskStepInput | None = None
            if not code and mailbox and step and step.await_decision:
                following = self._following(mailbox, step.position)
                if self._cancelled.is_set():
                    code, reason = ExitCode.cancelled, "cancelled"
            if not following or following.session != self._session:
                _print(
                    SessionEnded(
                        type="session_ended", time=now(), session=self._session, reason=reason
                    )
                )
            if not following:
                return code
            # Evidence belongs to the orchestrator. Even on a retained workspace,
            # never expose the runner's copy of a previous step to the next one.
            output_file.unlink(missing_ok=True)
            turn = turn + 1 if following.session == self._session else 1
            self._session = following.session
            self._adapter = self._make_adapter()
            step = following

    def _following(self, mailbox: Path, position: int) -> TaskStepInput | None:
        while not self._cancelled.is_set():
            try:
                decision = StepDecision.model_validate_json(mailbox.read_bytes())
            except FileNotFoundError, ValueError:
                # A Docker archive being copied in may be incomplete.
                self._cancelled.wait(0.1)
                continue
            mailbox.unlink()
            if decision.position != position or (
                decision.following and decision.following.position != position + 1
            ):
                raise ValueError("Wrong TaskStep decision")
            return decision.following
        return None

    def _run_session(
        self, home: Path, workspace: Path, files: Workspace, step: TaskStepInput | None, turn: int
    ) -> Report:
        started = now()
        version, problem = self._manifest.version, None
        self._question = step.prompt if step else self._spec.question
        introduced: list[WorkspacePath] = []
        try:
            if step and step.position > 1:
                if turn == 1:
                    reset_home(home)
                if step.reset_workspace:
                    empty(workspace)
            if not step or step.position == 1 or step.reset_workspace:
                files.write_starting_files()
            if step:
                introduced = files.introduce(step.files)
                self._before, self._omitted = files.snapshot()
            version = self._adapter.prepare(
                self._spec.model_copy(
                    update={
                        "question": self._question,
                        "task_step": None,
                        "chat_turn": turn if step else self._spec.chat_turn,
                    }
                ),
                home,
                workspace,
            )
        except Exception as error:
            problem = _failure(error, "preparing the harness")
        if turn == 1:
            _print(
                SessionStarted(
                    type="session_started",
                    time=started,
                    session=self._session,
                    harness_version=version,
                    settings=self._spec.settings,
                )
            )
        if step:
            _print(
                TaskStepStarted(
                    type="task_step_started",
                    time=started,
                    position=step.position,
                    session=self._session,
                    reset_workspace=step.reset_workspace,
                    introduced_files=introduced,
                )
            )
        if not problem:
            try:
                for event in self._adapter.run_session(self._question):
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

    def _save_output(
        self,
        files: Workspace,
        output_file: Path,
        step: TaskStepInput | None,
        ending: Finished | BudgetReached | Failed,
    ) -> None:
        output = TrialOutput(
            memory_files=self._spec.memory.files if self._spec.memory.on else None,
            final_answer=self._adapter.collect(),
            changed_files=files.changed_files(),
            removed_files=[WorkspacePath(path) for path in files.removed_files()],
        )
        if step:
            output.steps = [
                StepOutput(
                    position=step.position,
                    prompt=self._question,
                    status=(
                        "budget_reached"
                        if isinstance(ending, BudgetReached)
                        else "completed"
                        if isinstance(ending, Finished)
                        else "interrupted"
                    ),
                    starting_files=self._before,
                    omitted_starting_files=self._omitted,
                    final_answer=output.final_answer,
                    changed_files=output.changed_files,
                    removed_files=output.removed_files,
                )
            ]
        try:
            output_file.unlink(missing_ok=True)
            output_file.write_text(output.model_dump_json(exclude_unset=True))
        except OSError:
            # Half an output would read as a whole one that is broken.
            output_file.unlink(missing_ok=True)
            raise

    def _end(
        self, ending: Finished | BudgetReached | Failed, steps: int, step: TaskStepInput | None
    ) -> tuple[int, Literal["finished", "error", "limit_reached", "cancelled"]]:
        match ending:
            case Finished():
                reason, code = "finished", ExitCode.finished
            case Failed() if self._cancelled.is_set():
                # Whatever failed, failed because the harness was being stopped.
                reason, code = "cancelled", ExitCode.cancelled
            case BudgetReached(limit):
                reason, code = "limit_reached", ExitCode.budget_reached
                budgets = {"steps": self._spec.step_budget, "tokens": self._spec.token_budget}
                if step:
                    budgets["steps"] = min(step.step_budget or budgets["steps"], budgets["steps"])
                    budgets["tokens"] = min(
                        step.token_budget or budgets["tokens"], budgets["tokens"]
                    )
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
        if step:
            _print(
                TaskStepEnded(
                    type="task_step_ended",
                    time=now(),
                    session=self._session,
                    position=step.position,
                    reason=reason,
                )
            )
        return code, reason


def now() -> str:
    """The time as every trace event has it."""
    return as_time(datetime.now(UTC))


def as_time(moment: datetime) -> str:
    """A moment in UTC, written as every trace event has it."""
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def message_event(
    sender: Literal["system", "user", "assistant"], text: str, reasoning: str | None = None
) -> MessageEvent:
    """What was said, at the time it is reported."""
    return MessageEvent(type="message", time=now(), sender=sender, text=text, reasoning=reasoning)


def _failure(error: Exception, where: str) -> Failed:
    traceback.print_exception(error)
    # The system refused something, such as a write to a full disk. Anything else is a harness's.
    fault = "container" if isinstance(error, OSError) else "harness"
    return Failed(fault, where, str(error) or type(error).__name__)


def _print(event: Contract) -> None:
    sys.stdout.write(event.model_dump_json() + "\n")
    sys.stdout.flush()


def reset_session(home: Path, workspace: Path) -> None:
    empty(workspace)
    reset_home(home)


def reset_home(home: Path) -> None:
    empty(home)
    (home / "tmp").mkdir()


def empty(root: Path) -> None:
    for child in root.iterdir():
        if not child.is_symlink() and child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()
