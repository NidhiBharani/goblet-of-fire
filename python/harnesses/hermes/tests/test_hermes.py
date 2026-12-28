"""Evidence from the real library with the model names in MOD-02."""

import json

import pytest

from adapter_kit import Finished, Harness, Trials, check, marker, read_manifests
from adapter_kit.trials import builds
from contracts import (
    MemoryLoaded,
    MemoryWritten,
    MessageEvent,
    ProfileSkill,
    SkillOffered,
    SkillUsed,
    StartingFile,
    TaskStepInput,
    ToolResult,
)

RELEASES = [Harness(build) for build in builds(read_manifests()["hermes"])]


@pytest.mark.parametrize("release", RELEASES, ids=lambda h: h.manifest.version)
@pytest.mark.parametrize("model", ["mistral-large-4", "deepseek-v4-pro"])
def test_remembers_each_change(release: Harness, model: str, trials: Trials) -> None:
    spec = trials.spec(release.script("remember"))
    spec.settings.model = model
    spec.memory.on = True
    run = trials.run(release.manifest, spec)
    events = check(run, release.manifest, Finished())

    assert run.output and run.output.final_answer == "The reference is blue."
    assert [(e.source, e.text) for e in events if isinstance(e, MemoryLoaded)] == [
        ("MEMORY.md", ""),
        ("USER.md", ""),
    ]
    assert [(e.source, e.before, e.after) for e in events if isinstance(e, MemoryWritten)] == [
        ("MEMORY.md", None, "Reference is red."),
        ("MEMORY.md", "Reference is red.", "Reference is blue."),
    ]
    assert [e.failed for e in events if isinstance(e, ToolResult)] == [False, False]


@pytest.mark.parametrize("release", RELEASES, ids=lambda h: h.manifest.version)
def test_distinguishes_an_opened_skill_from_the_ones_in_the_prompt(
    release: Harness, trials: Trials
) -> None:
    run = trials.run(release.manifest, trials.spec(release.script("skill")))
    events = check(run, release.manifest, Finished())
    assert "Connecting to the model gateway." in run.log
    assert "Blocked a non-gateway connection." not in run.log
    assert run.spec.trial_token not in run.log + "".join(run.lines)
    offered = [s for e in events if isinstance(e, SkillOffered) for s in e.skills]
    opened = [e.skill for e in events if isinstance(e, SkillUsed)]
    assert len(offered) > 1
    assert [s.name for s in opened] == ["hermes-agent"]
    assert opened[0].version == "3.3.0"
    assert opened[0] in offered
    assert any(
        isinstance(e, MessageEvent) and e.sender == "system" and "- hermes-agent:" in e.text
        for e in events
    )


@pytest.mark.parametrize("release", RELEASES, ids=lambda h: h.manifest.version)
def test_a_chat_reply_reports_only_its_own_tool_calls(release: Harness, trials: Trials) -> None:
    first = trials.spec(release.script("chat-tools"))
    first.chat_turn = 1
    second = trials.spec("Now the other file.")
    second.chat_turn = 2
    for reply, path in zip(
        trials.chat(release.manifest, [first, second]), ["one.txt", "two.txt"], strict=True
    ):
        events = [json.loads(line) for line in reply.lines]
        calls = [e["arguments"]["path"] for e in events if e["type"] == "tool_call"]
        failed = [e["failed"] for e in events if e["type"] == "tool_result"]
        assert (calls, failed) == ([path], [False])


@pytest.mark.parametrize("release", RELEASES, ids=lambda h: h.manifest.version)
def test_linked_sessions_with_and_without_a_profile(release: Harness, trials: Trials) -> None:
    plain = trials.spec("Check the order.")
    plain.memory.on = True
    recall = TaskStepInput(
        position=2, session=2, reset_workspace=True, prompt=marker("recall-reference")
    )
    pinned = plain.model_copy(deep=True)
    pinned.instructions = "Always check order references."
    pinned.memory.files = [StartingFile(path="MEMORY.md", content="Reference is blue.")]
    pinned.skills.profile = [
        ProfileSkill(
            name="check-orders",
            version=7,
            files=[
                StartingFile(
                    path="SKILL.md",
                    content="---\nname: check-orders\ndescription: Check.\n---\nRead the file.",
                )
            ],
        )
    ]
    for spec, answer, seed in [(pinned, "Blue.", "Reference is blue."), (plain, "Unknown.", "")]:
        run = trials.run(release.manifest, spec, following=[recall])
        events = check(run, release.manifest, Finished())
        assert run.output and run.output.final_answer == answer
        assert [
            (e.session, e.text)
            for e in events
            if isinstance(e, MemoryLoaded) and e.source == "MEMORY.md"
        ] == [(1, seed), (2, seed)]
        systems = [e.text for e in events if isinstance(e, MessageEvent) and e.sender == "system"]
        assert sum(pinned.instructions in text for text in systems) == (2 if seed else 0)
        offered = [e for e in events if isinstance(e, SkillOffered)]
        assert [e.session for e in offered] == [1, 2]
        for offer in offered:
            skills = {(s.name, s.version) for s in offer.skills}
            assert ("hermes-agent", "3.3.0") in skills
            assert (("check-orders", "7") in skills) == bool(seed)
