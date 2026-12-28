"""What every run must print and how it must end, whatever the harness."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, NoReturn

from pydantic import ValidationError

from contracts import (
    ErrorEvent,
    HarnessManifest,
    LimitReached,
    MemoryLoaded,
    MemoryWritten,
    MessageEvent,
    ModelCall,
    SessionEnded,
    SessionStarted,
    SkillOffered,
    SkillUsed,
    TaskStepEnded,
    TaskStepSkipped,
    TaskStepStarted,
    ToolCall,
    ToolResult,
    TraceEvent,
    TrialOutput,
    TrialSpec,
)

type Event = (
    SessionStarted
    | SessionEnded
    | TaskStepStarted
    | TaskStepEnded
    | TaskStepSkipped
    | MessageEvent
    | ModelCall
    | ToolCall
    | ToolResult
    | MemoryLoaded
    | MemoryWritten
    | SkillOffered
    | SkillUsed
    | LimitReached
    | ErrorEvent
)


class ContractBreachError(AssertionError):
    """An adapter broke the contract. The message says how."""


@dataclass(frozen=True)
class Run:
    """What one trial container left behind."""

    spec: TrialSpec
    lines: Sequence[str]
    """Standard output."""
    exit_code: int | None
    """None when it did not end in time and had to be killed."""
    output: TrialOutput | None
    log: str = ""
    """Standard error."""


@dataclass(frozen=True)
class Finished:
    """The harness finished by itself."""


@dataclass(frozen=True)
class Budget:
    """The gateway refused a call over a budget."""

    limit: Literal["steps", "tokens"]


@dataclass(frozen=True)
class Fault:
    """Something failed, and whose fault it was."""

    fault: Literal["harness", "provider"]
    says: str = ""
    """What the message must mention."""


@dataclass(frozen=True)
class Cancelled:
    """The runner was sent a stop signal."""


type Ending = Finished | Budget | Fault | Cancelled


def check(run: Run, manifest: HarnessManifest, ending: Ending) -> list[Event]:
    """Returns the run's events, or raises a ContractBreachError."""
    try:
        events = _read_events(run.lines)
        if run.exit_code is None:
            _breach("the run did not stop, and was killed")
        _check_frame(run, manifest, events)
        _check_conversation(run, events)
        _check_ending(run, events, ending)
    except ContractBreachError as breach:
        breach.add_note("\n".join(["It printed:", *run.lines, "Its log:", run.log]))
        raise
    return events


def _read_events(lines: Sequence[str]) -> list[Event]:
    events: list[Event] = []
    for number, line in enumerate(lines, start=1):
        try:
            events.append(TraceEvent.model_validate_json(line).root)
        except ValidationError as error:
            _breach(f"line {number} is not a valid trace event: {error}")
    return events


def _check_frame(run: Run, manifest: HarnessManifest, events: list[Event]) -> None:
    if run.spec.task_step:
        start = 0
        for number, session in enumerate([e for e in events if isinstance(e, SessionStarted)], 1):
            end = next(
                (i for i in range(start, len(events)) if isinstance(events[i], SessionEnded)), None
            )
            if end is None:
                _breach("missing session end")
            part = events[start : end + 1]
            if session.session != number:
                _breach("wrong session number")
            single = run.spec.model_copy(update={"task_step": None})
            one = Run(single, run.lines, run.exit_code, run.output)
            _check_frame(one, manifest, part)
            if any(
                e.session != number
                for e in part
                if isinstance(
                    e,
                    (
                        SessionStarted,
                        SessionEnded,
                        MemoryLoaded,
                        MemoryWritten,
                        SkillOffered,
                        SkillUsed,
                    ),
                )
            ):
                _breach("wrong session number")
            start = end + 1
            last = part[-1]
            if isinstance(last, SessionEnded) and last.reason != "finished":
                break
        if not start or start != len(events):
            _breach("unexpected session")
        return
    started = [event for event in events if isinstance(event, SessionStarted)]
    if len(started) != 1 or events[0] is not started[0]:
        _breach("a session started event must come first, and once")
    if started[0].harness_version != manifest.version:
        _breach(
            f"session started says version {started[0].harness_version}, "
            f"the manifest says {manifest.version}"
        )
    if started[0].settings != run.spec.settings:
        _breach("session started does not have the settings of the trial spec")
    ended = [event for event in events if isinstance(event, SessionEnded)]
    if len(ended) != 1 or events[-1] is not ended[0]:
        _breach("a session ended event must come last, and once")


def _check_conversation(run: Run, events: list[Event]) -> None:
    if any(isinstance(event, ModelCall) for event in events):
        _breach("an adapter printed a model call event, which only the model gateway writes")
    open_calls: dict[str, str] = {}
    for event in events:
        if isinstance(event, ToolCall):
            open_calls[event.call_id] = event.tool
        if isinstance(event, ToolResult) and open_calls.pop(event.call_id, None) != event.tool:
            _breach(f"the tool result {event.call_id} has no tool call before it")
    if open_calls and run.exit_code == 0:
        _breach(f"No tool result for {list(open_calls)}")
    asked = [e.text for e in events if isinstance(e, MessageEvent) and e.sender == "user"]
    if asked and asked[0] != run.spec.question:
        _breach("the first user message is not the question")


def _check_ending(run: Run, events: list[Event], ending: Ending) -> None:
    reason, code = {
        Finished: ("finished", 0),
        Budget: ("limit_reached", 10),
        Fault: ("error", 20),
        Cancelled: ("cancelled", 143),
    }[type(ending)]
    last = events[-1]
    if isinstance(last, SessionEnded) and last.reason != reason:
        _breach(f'session ended says "{last.reason}", not "{reason}"')

    limits = [event for event in events if isinstance(event, LimitReached)]
    errors = [event for event in events if isinstance(event, ErrorEvent)]
    if isinstance(ending, Budget):
        budgets = {"steps": run.spec.step_budget, "tokens": run.spec.token_budget}
        if [(e.limit, e.value) for e in limits] != [(ending.limit, budgets[ending.limit])]:
            _breach(f"one limit reached event must name the {ending.limit} budget and its value")
    elif limits:
        _breach("a limit reached event, but no budget was reached")
    if isinstance(ending, Fault):
        if [error.fault for error in errors] != [ending.fault]:
            _breach(f"one error event must say the {ending.fault} failed")
        if ending.says not in errors[0].message:
            _breach(f'the error event does not mention "{ending.says}": {errors[0].message}')
    elif errors:
        _breach(f"an error event, but nothing failed: {errors[0].message}")

    if run.exit_code != code:
        _breach(f"the exit code is {run.exit_code}, not {code}")
    if run.output is None:
        _breach("no trial output was written")
    said = [e.text for e in events if isinstance(e, MessageEvent) and e.sender == "assistant"]
    if isinstance(ending, Finished) and [run.output.final_answer] != said[-1:]:
        _breach("the final answer is not the last assistant message")


def _breach(what: str) -> NoReturn:
    raise ContractBreachError(what)
