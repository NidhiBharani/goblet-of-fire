"""OpenCode's own tools, driven by the canned model."""

import json
from pathlib import Path

import pytest

from adapter_kit import Cancelled, Finished, Harness, Trials, check, read_manifests
from contracts import MessageEvent, SkillOffered, SkillUsed, ToolCall, ToolResult

OPENCODE = Harness(read_manifests()["opencode"])


def test_a_tool_call_is_visible_while_it_can_still_be_stopped(trials: Trials) -> None:
    run = trials.run(
        OPENCODE.manifest,
        trials.spec(OPENCODE.script("wait")),
        cancel_when=lambda line: '"tool_call"' in line,
    )

    events = check(run, OPENCODE.manifest, Cancelled())
    assert [(e.tool, e.purpose_group) for e in events if isinstance(e, ToolCall)] == [
        ("bash", "terminal")
    ]
    assert run.output and run.output.changed_files == []


def test_lists_available_skills_and_reports_the_one_loaded_without_memory(trials: Trials) -> None:
    files = {
        ".opencode/skills/total/SKILL.md": (
            "---\nname: total\ndescription: Total the orders.\n---\nAdd the amount column."
        )
    }
    run = trials.run(OPENCODE.manifest, trials.spec(OPENCODE.script("skill"), files))

    events = check(run, OPENCODE.manifest, Finished())
    assert [e.type for e in events] == [
        "session_started",
        "skill_offered",
        "message",
        "tool_call",
        "tool_result",
        "skill_used",
        "message",
        "session_ended",
    ]
    assert [[s.name for s in e.skills] for e in events if isinstance(e, SkillOffered)] == [
        ["customize-opencode", "total"]
    ]
    assert [(e.skill.name, e.skill.version) for e in events if isinstance(e, SkillUsed)] == [
        ("total", None)
    ]
    assert any(isinstance(e, ToolResult) and "Add the amount column." in e.output for e in events)


@pytest.mark.parametrize("model", ["mistral-large-4", "deepseek-v4-pro"])
def test_each_model_runs_a_tool_and_answers(trials: Trials, model: str) -> None:
    spec = trials.spec(OPENCODE.script("orders"), {"orders.csv": "amount\n12\n9\n21\n"})
    spec.settings.model = model
    run = trials.run(OPENCODE.manifest, spec)

    events = check(run, OPENCODE.manifest, Finished())
    assert [(e.tool, e.purpose_group) for e in events if isinstance(e, ToolCall)] == [
        ("read", "files")
    ]
    assert any(isinstance(e, ToolResult) and "amount" in e.output for e in events)
    assert run.output and run.output.final_answer == f"{model} answered 42."


def test_the_capability_map_agrees_with_the_runner(trials: Trials) -> None:
    declared = json.loads(trials.start(OPENCODE.manifest, "--capabilities"))
    entry = json.loads((Path(__file__).parents[1] / "capabilities.json").read_text())
    assert OPENCODE.manifest.version in entry["harness_versions"]
    assert declared.keys() == entry["settings"].keys()
    for name, setting in entry["settings"].items():
        assert declared[name]["supported"] == (setting["support"] == "yes")
        assert declared[name]["applied_by"] == setting.get("applied_by")
        assert declared[name]["reason"] == setting["reason"]
    assert not declared["memory_mode"]["supported"]
    assert "no built-in memory" in declared["memory_mode"]["reason"]


def test_reads_instructions_without_loading_workspace_configuration(trials: Trials) -> None:
    files = {
        "AGENTS.md": "Give totals in whole dollars.",
        "opencode.json": '{"enabled_providers": [], "permission": "deny"}',
    }
    run = trials.run(OPENCODE.manifest, trials.spec("What is the total?", files))
    events = check(run, OPENCODE.manifest, Finished())

    assert [(e.sender, e.text) for e in events if isinstance(e, MessageEvent)] == [
        ("system", "Give totals in whole dollars."),
        ("user", "What is the total?"),
        ("assistant", "The total is 42."),
    ]


def test_a_nonzero_command_is_a_failed_tool_in_a_finished_session(trials: Trials) -> None:
    run = trials.run(OPENCODE.manifest, trials.spec(OPENCODE.script("terminal")))
    events = check(run, OPENCODE.manifest, Finished())

    assert [(e.tool, e.failed, e.output.strip()) for e in events if isinstance(e, ToolResult)] == [
        ("bash", True, "missing orders.csv")
    ]


def test_the_terminal_cannot_read_the_gateway_key_file(trials: Trials) -> None:
    run = trials.run(OPENCODE.manifest, trials.spec(OPENCODE.script("key")))
    events = check(run, OPENCODE.manifest, Finished())
    assert [e.output.strip() for e in events if isinstance(e, ToolResult)] == ["absent"]
