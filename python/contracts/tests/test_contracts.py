import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from contracts import TraceEvent, TrialSpec

# packages/contracts/test/contracts.test.ts reads the same files, so the outcomes must agree.
EXAMPLES = Path(__file__).parents[3] / "packages" / "contracts" / "examples"

MODELS: dict[str, type[BaseModel]] = {"TrialSpec": TrialSpec, "TraceEvent": TraceEvent}

FILES = [
    "TrialSpec",
    # Every trace event in docs/prd/rules.md.
    "TraceEvent/session_started",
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
            example = {**first, **mistake.get("change", {})}
            example.pop(mistake.get("remove"), None)
            model = MODELS[file.split("/")[0]]
            params.append(pytest.param(model, example, mistake["fault"], id=f"{file}: {name}"))
    return params


def named(refusal: ValidationError) -> set[int | str]:
    """The fields a refusal names. Pydantic keeps the name of a missing event type apart."""
    fields = {part for error in refusal.errors() for part in error["loc"]}
    tags = {error.get("ctx", {}).get("discriminator", "").strip("'") for error in refusal.errors()}
    return fields | tags


@pytest.mark.parametrize(("model", "example"), valid_examples())
def test_accepts(model: type[BaseModel], example: object) -> None:
    assert model.model_validate(example).model_dump(mode="json") == example


@pytest.mark.parametrize(("model", "example", "fault"), invalid_examples())
def test_refuses(model: type[BaseModel], example: object, fault: str) -> None:
    with pytest.raises(ValidationError) as refusal:
        model.model_validate(example)

    assert fault in named(refusal.value)
