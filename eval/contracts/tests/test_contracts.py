import json
from copy import deepcopy
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from contracts import (
    ComparisonRequest,
    ComparisonResult,
    ExitCode,
    GatewayError,
    GradeRequest,
    GradeResult,
    HarnessManifest,
    JudgeMarksRequest,
    SampleSizeRequest,
    SampleSizeResult,
    StatisticalCalibrationRequest,
    StatisticalCalibrationResult,
    TraceEvent,
    TrialOutput,
    TrialSpec,
)

# packages/contracts/test/contracts.test.ts reads the same files, so the outcomes must agree.
EXAMPLES = Path(__file__).parents[3] / "packages" / "contracts" / "examples"

MODELS: dict[str, type[BaseModel]] = {
    "TrialSpec": TrialSpec,
    "TraceEvent": TraceEvent,
    "GradeRequest": GradeRequest,
    "GradeResult": GradeResult,
    "JudgeMarksRequest": JudgeMarksRequest,
    "ComparisonRequest": ComparisonRequest,
    "ComparisonResult": ComparisonResult,
    "SampleSizeRequest": SampleSizeRequest,
    "SampleSizeResult": SampleSizeResult,
    "StatisticalCalibrationRequest": StatisticalCalibrationRequest,
    "StatisticalCalibrationResult": StatisticalCalibrationResult,
    "TrialOutput": TrialOutput,
    "GatewayError": GatewayError,
    "HarnessManifest": HarnessManifest,
}

FILES = [
    "TrialSpec",
    # Every trace event in docs/prd/rules.md.
    "TraceEvent/session_started",
    "TraceEvent/task_step_skipped",
    "TraceEvent/task_step_ended",
    "TraceEvent/task_step_started",
    "TraceEvent/session_ended",
    "TraceEvent/message",
    "TraceEvent/model_call",
    "TraceEvent/tool_call",
    "TraceEvent/tool_result",
    "TraceEvent/memory_loaded",
    "TraceEvent/memory_written",
    "TraceEvent/skill_offered",
    "TraceEvent/skill_used",
    "TraceEvent/limit_reached",
    "TraceEvent/error",
    "GradeRequest",
    "GradeResult",
    "JudgeMarksRequest",
    "ComparisonRequest",
    "ComparisonResult",
    "SampleSizeRequest",
    "SampleSizeResult",
    "StatisticalCalibrationRequest",
    "StatisticalCalibrationResult",
    "TrialOutput",
    "GatewayError",
    "HarnessManifest",
]


def read(file: str) -> dict[str, Any]:
    return json.loads((EXAMPLES / f"{file}.json").read_text())


def valid_examples() -> list[Any]:
    return [
        pytest.param(MODELS[file.split("/")[0]], example, id=f"{file}: {name}")
        for file in FILES
        for name, example in read(file)["valid"].items()
    ]


def invalid_examples() -> list[Any]:
    """Each is the first valid example with one thing wrong, and the field a refusal must name."""
    params: list[Any] = []
    for file in FILES:
        examples = read(file)
        first = next(iter(examples["valid"].values()))
        for name, mistake in examples["invalid"].items():
            example = make_invalid(first, mistake)
            model = MODELS[file.split("/")[0]]
            params.append(pytest.param(model, example, mistake["fault"], id=f"{file}: {name}"))
    return params


def make_invalid(example: Any, mistake: dict[str, Any]) -> Any:  # noqa: ANN401
    """A copy with the value at the mistake's JSON Pointer replaced, added or removed."""
    *parents, last = mistake["path"].split("/")[1:]
    changed = parent = deepcopy(example)
    for key in parents:
        parent = parent[int(key) if isinstance(parent, list) else key]
    field = int(last) if isinstance(parent, list) else last
    if mistake.get("remove"):
        del parent[field]
    else:
        parent[field] = mistake["value"]
    return changed


def named(refusal: ValidationError) -> set[int | str]:
    """The fields a refusal names. Pydantic keeps the name of a missing event type apart."""
    fields = {part for error in refusal.errors() for part in error["loc"]}
    tags = {error.get("ctx", {}).get("discriminator", "").strip("'") for error in refusal.errors()}
    return fields | tags


@pytest.mark.parametrize(("model", "example"), valid_examples())
def test_accepts(model: type[BaseModel], example: object) -> None:
    assert model.model_validate(example).model_dump(mode="json", exclude_unset=True) == example


@pytest.mark.parametrize(("model", "example", "fault"), invalid_examples())
def test_refuses(model: type[BaseModel], example: object, fault: str) -> None:
    with pytest.raises(ValidationError) as refusal:
        model.model_validate(example)

    assert fault in named(refusal.value)


def test_names_the_exit_codes() -> None:
    codes = {code.name: code.value for code in ExitCode}

    assert codes == {"finished": 0, "budget_reached": 10, "harness_error": 20, "cancelled": 143}


@pytest.mark.parametrize("code", read("ExitCode")["valid"].values())
def test_accepts_exit_code(code: int) -> None:
    assert ExitCode(code) == code


@pytest.mark.parametrize(
    "code", [mistake["value"] for mistake in read("ExitCode")["invalid"].values()]
)
def test_refuses_exit_code(code: object) -> None:
    with pytest.raises(ValueError, match="ExitCode"):
        ExitCode(code)
