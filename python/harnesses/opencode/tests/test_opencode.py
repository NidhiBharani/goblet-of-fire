"""OpenCode's own tools, driven by the canned model."""

from adapter_kit import Cancelled, Harness, Trials, check, read_manifests
from contracts import ToolCall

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
