import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from contracts import TrialSpec

# packages/contracts/test/contracts.test.ts reads the same files, so the outcomes must agree.
EXAMPLES = Path(__file__).parents[3] / "packages" / "contracts" / "examples"

MODELS: dict[str, type[BaseModel]] = {"TrialSpec": TrialSpec}

FILES = ["TrialSpec"]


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


@pytest.mark.parametrize(("model", "example"), valid_examples())
def test_accepts(model: type[BaseModel], example: object) -> None:
    assert model.model_validate(example).model_dump(mode="json") == example


@pytest.mark.parametrize(("model", "example", "fault"), invalid_examples())
def test_refuses(model: type[BaseModel], example: object, fault: str) -> None:
    with pytest.raises(ValidationError) as refusal:
        model.model_validate(example)

    assert fault in {part for error in refusal.value.errors() for part in error["loc"]}
