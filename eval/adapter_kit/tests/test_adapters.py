"""The contract, run against every harness. The model is canned; the harness is always the real one.

`uv run pytest adapter_kit --harness NAME` runs it for one harness.
"""

import json
from typing import Literal, get_args

import pytest
from jsonschema import validate

from adapter_kit import Budget, Cancelled, Fault, Finished, Harness, Trials, check, docker, marker
from adapter_kit.trials import HARNESSES, REPO
from contracts import (
    ErrorEvent,
    LimitReached,
    MemoryLoaded,
    MemoryWritten,
    MessageEvent,
    ProfileSkill,
    SessionStarted,
    SkillOffered,
    SkillUsed,
    StartingFile,
    TaskStepEnded,
    TaskStepInput,
    TaskStepStarted,
    ToolCall,
    ToolResult,
)
from runner import HOME, WORKSPACE
from runner.capabilities import SettingName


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
        "memory_files": None,
        "steps": [],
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
    assert [file.model_dump(exclude_none=True) for file in run.output.changed_files] == [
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
    declared = json.loads(trials.start(harness.manifest, "--capabilities"))["settings"]

    assert set(declared) == set(get_args(SettingName.__value__))
    file = HARNESSES / harness.manifest.name / "capabilities.json"
    settings = json.loads(file.read_text())["settings"]
    for name, setting in declared.items():
        assert setting["reason"], name
        assert (setting["applied_by"] is not None) == (setting["support"] == "yes"), name
        # The image carries the folder's own file.
        assert setting == {key: settings[name].get(key) for key in setting}, name


def test_can_write_only_in_its_home_and_workspace(harness: Harness, trials: Trials) -> None:
    image = json.loads(docker("image", "inspect", trials.image(harness.manifest)).stdout)[0]

    assert set(image["Config"]["Volumes"]) == {str(HOME), str(WORKSPACE)}
    assert image["Config"]["User"] not in ("", "0", "root")


def test_linked_sessions_restore_files_and_stop_on_limit(harness: Harness, trials: Trials) -> None:
    spec = trials.spec(harness.script("plant"), {"planted.txt": "original"})
    second = TaskStepInput(position=2, session=2, reset_workspace=True, prompt="Another question")
    run = trials.run(harness.manifest, spec, following=[second])
    events = check(run, harness.manifest, Finished())
    assert [e.session for e in events if isinstance(e, SessionStarted)] == [1, 2]
    assert run.output and run.output.changed_files == [] and run.output.removed_files == []
    assert run.output.final_answer == "The total is 42."
    second.prompt = marker("kit-step-budget")
    third = TaskStepInput(position=3, session=3, reset_workspace=True, prompt="Never reached")
    stopped = check(
        trials.run(harness.manifest, spec, following=[second, third]),
        harness.manifest,
        Budget("steps"),
    )
    assert [e.session for e in stopped if isinstance(e, SessionStarted)] == [1, 2]


@pytest.mark.parametrize("mode", ["own_and_profile", "profile_only", "off"])
def test_profile_and_tool_selection(
    harness: Harness, trials: Trials, mode: Literal["own_and_profile", "profile_only", "off"]
) -> None:
    spec = trials.spec(harness.script("profile") if mode != "off" else "Count")
    spec.instructions = "Report the quantity."
    spec.skills.mode = mode
    spec.skills.profile = [
        ProfileSkill(
            name="total",
            version=7,
            files=[
                StartingFile(
                    path="SKILL.md",
                    content="---\nname: total\ndescription: Count orders.\n---\nCount them.",
                )
            ],
        )
    ]
    spec.tools = ["files"]
    run = trials.run(harness.manifest, spec)
    events = check(run, harness.manifest, Finished())
    assert any(isinstance(e, MessageEvent) and spec.instructions in e.text for e in events)
    offered = [(s.name, s.version) for e in events if isinstance(e, SkillOffered) for s in e.skills]
    if mode == "off":
        assert offered == []
        return
    assert run.output and run.output.final_answer == "Profile applied."
    if mode == "profile_only":
        assert offered == [("total", "7")]
    assert ("total", "7") in offered
    assert [(e.skill.name, e.skill.version) for e in events if isinstance(e, SkillUsed)] == [
        ("total", "7")
    ]


def test_only_memory_can_carry_a_reference(harness: Harness, trials: Trials) -> None:
    declared = json.loads(trials.start(harness.manifest, "--capabilities"))["settings"]
    spec = trials.spec("Reference is blue.")
    recall_step = TaskStepInput(
        position=2, session=2, reset_workspace=True, prompt=marker("recall-reference")
    )
    spec.memory.files = [StartingFile(path="MEMORY.md", content="Reference is blue.")]
    off = trials.run(harness.manifest, spec, following=[recall_step])
    events = check(off, harness.manifest, Finished())
    assert off.output and off.output.final_answer == "Unknown." and off.output.memory_files is None
    assert not any(isinstance(e, (MemoryLoaded, MemoryWritten)) for e in events)
    if declared["memory_mode"]["support"] != "yes":
        return
    spec.memory.on = True
    spec.memory.files = []
    spec.question = "Reference is blue. " + harness.script("save-reference")
    run = trials.run(harness.manifest, spec, following=[recall_step])
    events = check(run, harness.manifest, Finished())
    assert run.output and run.output.final_answer == "Blue."
    assert [
        (e.session, e.text)
        for e in events
        if isinstance(e, MemoryLoaded) and e.source == "MEMORY.md"
    ] == [(1, ""), (2, "Reference is blue.")]
    assert [(e.session, e.before, e.after) for e in events if isinstance(e, MemoryWritten)] == [
        (1, None, "Reference is blue.")
    ]

    # Replaying a prompt in a new conversation uses its own initial memory.
    recall = trials.spec(marker("recall-reference"))
    recall.chat_turn = 1
    recall.memory.on = True
    recall.memory.files = [StartingFile(path="MEMORY.md", content="Reference is blue.")]
    (original,) = trials.chat(harness.manifest, [recall])
    recall.memory.files = []
    (replay,) = trials.chat(harness.manifest, [recall])
    assert original.output and original.output.final_answer == "Blue."
    assert replay.output and replay.output.final_answer == "Unknown."


def test_chat_continues_until_a_new_session(harness: Harness, trials: Trials) -> None:
    first = trials.spec(marker("chat-turns"))
    first.chat_turn = 1
    second = trials.spec("Continue.")
    second.chat_turn = 2
    fresh = trials.spec("Start again.")
    fresh.chat_turn = 1
    replies = trials.chat(harness.manifest, [first, second, fresh])
    assert [r.output.final_answer for r in replies if r.output] == [
        "First reply.",
        "Second reply.",
        "The total is 42.",
    ]


def test_task_steps_keep_history_and_workspace_independently(
    harness: Harness, trials: Trials
) -> None:
    spec = trials.spec(marker("chat-turns"), {"base.txt": "first"})
    spec.task_step = TaskStepInput(
        position=1,
        session=1,
        prompt=spec.question,
        files=[StartingFile(path="note", content="original")],
    )
    following = [
        TaskStepInput(
            position=2,
            session=1,
            prompt="Continue.",
            reset_workspace=True,
            files=[StartingFile(path="note", content="second")],
        ),
        TaskStepInput(
            position=3,
            session=2,
            prompt="Start again.",
            files=[StartingFile(path="note", content="incoming")],
        ),
    ]
    run = trials.run(harness.manifest, spec, following=following)
    events = check(run, harness.manifest, Finished())
    assert [e.session for e in events if isinstance(e, SessionStarted)] == [1, 2]
    started = [e for e in events if isinstance(e, TaskStepStarted)]
    assert [e.position for e in started] == [1, 2, 3]
    # A name already in use gets a number, and the prompt says nothing of the files (ADR-0018).
    assert [[path.root for path in e.introduced_files] for e in started] == [
        ["note"],
        ["note"],
        ["note.1"],
    ]
    assert [e.position for e in events if isinstance(e, TaskStepEnded)] == [1, 2, 3]
    assert run.output and run.output.steps
    assert [step.final_answer for step in run.output.steps] == [
        "First reply.",
        "Second reply.",
        "The total is 42.",
    ]
    assert [[f.content for f in step.changed_files] for step in run.output.steps] == [
        ["original"],
        ["second"],
        ["second", "incoming"],
    ]
    prompts = [e.text for e in events if isinstance(e, MessageEvent) and e.sender == "user"]
    assert prompts == [spec.question, "Continue.", "Start again."]
    assert [step.prompt for step in run.output.steps] == prompts
