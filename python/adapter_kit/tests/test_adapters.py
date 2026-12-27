"""The contract, run against every harness. The model is canned; the harness is always the real one.

`uv run pytest adapter_kit --harness NAME` runs it for one harness.
"""

import json
from typing import Literal, get_args

import pytest
from jsonschema import validate

from adapter_kit import Budget, Cancelled, Fault, Finished, Harness, Trials, check, docker, marker
from adapter_kit.trials import HARNESSES, REPO
from contracts import ErrorEvent, LimitReached, MessageEvent, ToolCall, ToolResult
from runner import HOME, WORKSPACE
from runner.adapter import SettingName


def test_finishes_with_its_answer(harness: Harness, trials: Trials) -> None:
    run = trials.run(harness.manifest, trials.spec("What is the total?"))

    events = check(run, harness.manifest, Finished())
    messages = [(e.sender, e.text) for e in events if isinstance(e, MessageEvent)]
    assert messages[-2:] == [("user", "What is the total?"), ("assistant", "The total is 42.")]
    assert run.output
    assert run.output.model_dump() == {
        "final_answer": "The total is 42.",
        "changed_files": [],
        "removed_files": [],
    }


def test_passes_on_the_reasoning_the_provider_returns(harness: Harness, trials: Trials) -> None:
    run = trials.run(harness.manifest, trials.spec(marker("reasoning")))

    events = check(run, harness.manifest, Finished())
    said = [(e.sender, e.reasoning) for e in events if isinstance(e, MessageEvent)]
    assert said[-2:] == [
        ("user", None),
        ("assistant", "12 and 9 make 21, and 21 more make 42."),
    ]


def test_reports_its_tools_and_the_files_it_changed(harness: Harness, trials: Trials) -> None:
    starting_files = {"planted.txt": "as it was", "data/kept.csv": "2208,1240.00\n"}
    run = trials.run(harness.manifest, trials.spec(harness.script("plant"), starting_files))

    events = check(run, harness.manifest, Finished())
    calls = [e.call_id for e in events if isinstance(e, ToolCall) and e.purpose_group == "files"]
    results = [e.call_id for e in events if isinstance(e, ToolResult) and not e.failed]
    assert len(calls) == 2
    assert sorted(results) == sorted(calls)
    assert run.output
    assert [file.model_dump() for file in run.output.changed_files] == [
        {"path": "planted.txt", "content": "planted in the workspace\n"}
    ]


@pytest.mark.parametrize("limit", ["steps", "tokens"])
def test_stops_at_a_budget(
    harness: Harness, trials: Trials, limit: Literal["steps", "tokens"]
) -> None:
    script = {"steps": "kit-step-budget", "tokens": "kit-token-budget"}[limit]
    run = trials.run(harness.manifest, trials.spec(marker(script)))

    events = check(run, harness.manifest, Budget(limit))
    assert [e.step for e in events if isinstance(e, LimitReached)] == [1]
    failed = [e.tool for e in events if isinstance(e, ToolResult) and e.failed]
    assert failed == ["no_such_tool"]


@pytest.mark.parametrize(
    ("script", "says"),
    [
        ("kit-provider-fault", "The provider cannot be reached."),
        # What the gateway passes on as the provider gave it, and what it says itself.
        ("refusal", "refused"),
        ("kit-model-refused", "refused"),
        ("context-limit", "context"),
    ],
)
def test_names_the_provider(harness: Harness, trials: Trials, script: str, says: str) -> None:
    run = trials.run(harness.manifest, trials.spec(marker(script)))

    check(run, harness.manifest, Fault("provider", says))


def test_reports_a_crash_of_the_harness(harness: Harness, trials: Trials) -> None:
    run = trials.run(harness.manifest, trials.spec(harness.script("crash")))

    events = check(run, harness.manifest, Fault("harness"))
    assert any(isinstance(event, ToolCall) for event in events)
    assert run.output
    assert run.output.final_answer is None


def test_stops_when_told(harness: Harness, trials: Trials) -> None:
    def is_waiting(line: str) -> bool:
        return '"tool_call"' in line

    question = harness.script("wait")
    run = trials.run(harness.manifest, trials.spec(question), cancel_when=is_waiting)

    check(run, harness.manifest, Cancelled())


def test_stops_when_told_before_it_has_begun(harness: Harness, trials: Trials) -> None:
    question = harness.script("wait")
    run = trials.run(harness.manifest, trials.spec(question), cancel_when=lambda _: True)

    check(run, harness.manifest, Cancelled())


def test_says_so_when_the_gateway_is_not_there(harness: Harness, trials: Trials) -> None:
    spec = trials.spec("What is the total?")
    lost = spec.model_copy(update={"gateway_address": "http://gateway:9/v1"})
    run = trials.run(harness.manifest, lost)

    events = check(run, harness.manifest, Fault("provider"))
    assert [e.where for e in events if isinstance(e, ErrorEvent)] == ["a model call"]


def test_capability_entry(harness: Harness) -> None:
    folder = HARNESSES / harness.manifest.name
    entry = json.loads((folder / "capabilities.json").read_text())
    schema = REPO / "docs/reference/capability-map/capability.schema.json"
    validate(entry, json.loads(schema.read_text()))
    assert entry["kind"] == "adapter"
    assert entry["name"] == harness.manifest.name
    assert harness.manifest.version in entry["harness_versions"]


def test_declares_every_setting(harness: Harness, trials: Trials) -> None:
    declared = json.loads(trials.start(harness.manifest, "--capabilities"))

    assert set(declared) == set(get_args(SettingName.__value__))
    assert all(setting["reason"] for setting in declared.values())
    file = HARNESSES / harness.manifest.name / "capabilities.json"
    settings = json.loads(file.read_text())["settings"]
    assert set(settings) == set(declared)
    for name, setting in settings.items():
        assert declared[name]["supported"] == (setting["support"] == "yes"), name
        assert declared[name]["applied_by"] == setting.get("applied_by"), name
        assert declared[name].get("max_characters") == setting.get("max_characters"), name


def test_can_write_only_in_its_home_and_workspace(harness: Harness, trials: Trials) -> None:
    image = json.loads(docker("image", "inspect", trials.image(harness.manifest)).stdout)[0]

    assert set(image["Config"]["Volumes"]) == {str(HOME), str(WORKSPACE)}
    assert image["Config"]["User"] not in ("", "0", "root")
