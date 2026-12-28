"""The kit itself: a run that breaks the contract is refused, and the refusal says how."""

import dataclasses
import json
from typing import Any

import pytest

from adapter_kit import Budget, Cancelled, ContractBreachError, Ending, Fault, Finished, Run, check
from contracts import HarnessManifest, Settings, TrialMemory, TrialOutput, TrialSkills, TrialSpec

MANIFEST = HarnessManifest(name="some-harness", version="1.2.3", image="some-image")
SPEC = TrialSpec(
    later_sessions=[],
    instructions="",
    memory=TrialMemory(on=False, files=[]),
    skills=TrialSkills(mode="own_and_profile", profile=[]),
    tools=None,
    question="What is the total?",
    starting_files=[],
    settings=Settings(model="m", temperature=None, thinking_effort=None, max_output_tokens=None),
    step_budget=30,
    token_budget=200_000,
    time_limit_seconds=600,
    gateway_address="http://gateway:3000/v1",
    trial_token="token",  # noqa: S106
)
TIME = {"time": "2026-12-26T10:00:00.000Z"}
STARTED = {
    **TIME,
    "type": "session_started",
    "session": 1,
    "harness_version": "1.2.3",
    "settings": SPEC.settings.model_dump(),
}
ASKED = {**TIME, "type": "message", "sender": "user", "text": SPEC.question, "reasoning": None}
CALL: dict[str, Any] = {
    **TIME,
    "type": "tool_call",
    "call_id": "1",
    "tool": "read",
    "purpose_group": "files",
    "arguments": {},
}
RESULT = {
    **TIME,
    "type": "tool_result",
    "call_id": "1",
    "tool": "read",
    "output": "42",
    "failed": False,
    "duration_ms": None,
}
SAID = {**ASKED, "sender": "assistant", "text": "42"}
LIMIT = {**TIME, "type": "limit_reached", "limit": "steps", "value": 30, "step": 30}
ERROR = {**TIME, "type": "error", "fault": "harness", "where": "it", "message": "It crashed."}
MODEL_CALL: dict[str, Any] = {
    **TIME,
    "type": "model_call",
    "settings_sent": SPEC.settings.model_dump(),
    "real_model": None,
    "input_tokens": None,
    "output_tokens": None,
    "cost_usd": None,
    "duration_ms": 1,
    "rate_limit_wait_ms": 0,
    "retries": 0,
    "ending": "answered",
}


def ended(reason: str) -> dict[str, Any]:
    return {**TIME, "type": "session_ended", "session": 1, "reason": reason}


def run(code: int | None, *events: dict[str, Any], answer: str | None = "42") -> Run:
    output = TrialOutput(final_answer=answer, changed_files=[], removed_files=[])
    return Run(SPEC, [json.dumps(event) for event in events], code, output)


FINISHED = run(0, STARTED, ASKED, CALL, RESULT, SAID, ended("finished"))


@pytest.mark.parametrize(
    ("kept", "ending"),
    [
        (FINISHED, Finished()),
        (run(10, STARTED, ASKED, LIMIT, ended("limit_reached"), answer=None), Budget("steps")),
        (run(20, STARTED, ASKED, ERROR, ended("error"), answer=None), Fault("harness")),
        (run(143, STARTED, ended("cancelled"), answer=None), Cancelled()),
    ],
)
def test_accepts_a_run_that_keeps_the_contract(kept: Run, ending: Ending) -> None:
    assert len(check(kept, MANIFEST, ending)) == len(kept.lines)


BREACHES: dict[str, tuple[Run, Ending, str]] = {
    "no session started": (run(0, SAID, ended("finished")), Finished(), "session started"),
    "no session ended": (run(0, STARTED, SAID), Finished(), "session ended"),
    "nothing at all": (run(0), Finished(), "session started"),
    "an event after the end": (
        run(0, STARTED, ended("finished"), SAID),
        Finished(),
        "session ended",
    ),
    "no limit reached": (run(10, STARTED, ended("limit_reached")), Budget("steps"), "steps budget"),
    "another limit": (
        run(10, STARTED, LIMIT, ended("limit_reached")),
        Budget("tokens"),
        "tokens budget",
    ),
    "no error": (run(20, STARTED, ended("error")), Fault("harness"), "the harness failed"),
    "someone else's fault": (
        run(20, STARTED, ERROR, ended("error")),
        Fault("provider"),
        "the provider failed",
    ),
    "a wrong exit code": (dataclasses.replace(FINISHED, exit_code=20), Finished(), "exit code"),
    "a wrong reason": (FINISHED, Cancelled(), "cancelled"),
    "a cancel that does not stop it": (run(None, STARTED), Cancelled(), "did not stop"),
    "an invalid event": (run(0, STARTED, {"type": "nap"}), Finished(), "line 2"),
    "a line that is no event": (
        dataclasses.replace(FINISHED, lines=["Loading...", *FINISHED.lines]),
        Finished(),
        "line 1",
    ),
    "a model call": (run(0, STARTED, MODEL_CALL, ended("finished")), Finished(), "model call"),
    "a call with no result": (
        run(0, STARTED, CALL, SAID, ended("finished")),
        Finished(),
        "tool result",
    ),
    "a result with no call": (run(0, STARTED, RESULT, ended("finished")), Finished(), "tool call"),
    "another version": (
        run(0, {**STARTED, "harness_version": "1.2.4"}, SAID, ended("finished")),
        Finished(),
        "1.2.4",
    ),
    "no output": (dataclasses.replace(FINISHED, output=None), Finished(), "output"),
    "another answer": (
        run(0, STARTED, SAID, ended("finished"), answer="41"),
        Finished(),
        "final answer",
    ),
}


@pytest.mark.parametrize(("broken", "ending", "says"), BREACHES.values(), ids=BREACHES)
def test_refuses_a_run_that_breaks_it(broken: Run, ending: Ending, says: str) -> None:
    with pytest.raises(ContractBreachError, match=says):
        check(broken, MANIFEST, ending)
