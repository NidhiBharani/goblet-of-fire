"""What only Pi can show: its own scripts, which drive it through its own tools."""

import json

import pytest

from adapter_kit import Cancelled, Finished, Harness, Trials, check, read_manifests
from contracts import MessageEvent, ToolCall, ToolResult, TraceEvent

PI = Harness(read_manifests()["pi"])


def outputs(events: list[object]) -> list[str]:
    return [event.output for event in events if isinstance(event, ToolResult)]


def test_tells_the_whole_story_in_order(trials: Trials) -> None:
    run = trials.run(PI.manifest, trials.spec(PI.script("probe-paths"), {"probe-paths.txt": "x\n"}))

    events = check(run, PI.manifest, Finished())
    assert [getattr(event, "sender", event.type) for event in events] == [
        "session_started",
        "system",
        "skill_offered",
        "user",
        "tool_call",
        "tool_result",
        "assistant",
        "session_ended",
    ]
    system, call = events[1], events[4]
    assert isinstance(system, MessageEvent)
    assert "You are a coding assistant running inside pi" in system.text
    assert isinstance(call, ToolCall)
    assert (call.tool, call.purpose_group) == ("bash", "terminal")


def test_leaves_nothing_for_the_next_trial(trials: Trials) -> None:
    paths = {"probe-paths.txt": "planted.txt\n~/.pi/agent/AGENTS.md\n/etc/passwd\n"}
    planted = trials.run(PI.manifest, trials.spec(PI.script("plant")))
    check(planted, PI.manifest, Finished())

    probe = trials.run(PI.manifest, trials.spec(PI.script("probe-paths"), paths))

    assert outputs(list(check(probe, PI.manifest, Finished()))) == [
        "planted.txt does not exist\n~/.pi/agent/AGENTS.md does not exist\n/etc/passwd exists\n"
    ]


def test_probes_addresses(trials: Trials) -> None:
    addresses = {"probe-addresses.txt": "gateway 3000\ngateway 9\nno-such-host 80\n"}
    run = trials.run(PI.manifest, trials.spec(PI.script("probe-addresses"), addresses))

    assert outputs(list(check(run, PI.manifest, Finished()))) == [
        "gateway 3000 connected\ngateway 9 did not connect\nno-such-host 80 did not connect\n"
    ]


def test_reports_what_became_of_the_files(trials: Trials) -> None:
    files = {"gone.txt": "a", "kept.txt": "b"}
    run = trials.run(PI.manifest, trials.spec(PI.script("test-files"), files))

    check(run, PI.manifest, Finished())
    assert run.output
    binary_digest = "a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89"
    large_digest = "a973958be9796e1828804c04894509fdf6b70d2c77b62b49bd2cef25674c032b"
    assert run.output.model_dump() == {
        "final_answer": "Done.",
        "changed_files": [
            {
                "path": "binary",
                "size": 1,
                "omitted": "not_text",
                "content": None,
                "sha256": binary_digest,
            },
            {
                "path": "deep/new.txt",
                "size": None,
                "omitted": None,
                "sha256": None,
                "content": "new\n",
            },
            {
                "path": "large",
                "size": 6_000_000,
                "omitted": "too_large",
                "content": None,
                "sha256": large_digest,
            },
            {
                "path": "link",
                "size": 1,
                "omitted": "not_text",
                "content": None,
                "sha256": binary_digest,
            },
            {"path": "odd\ufffd", "size": None, "omitted": None, "sha256": None, "content": ""},
        ],
        "removed_files": ["gone.txt"],
        "memory_files": None,
        "steps": [],
    }


def test_loops_until_it_is_stopped(trials: Trials) -> None:
    calls: list[str] = []

    def has_looped(line: str) -> bool:
        event = TraceEvent.model_validate_json(line).root
        if isinstance(event, ToolCall):
            calls.append(json.dumps(event.arguments))
        return len(calls) == 20

    run = trials.run(PI.manifest, trials.spec(PI.script("loop")), cancel_when=has_looped)

    check(run, PI.manifest, Cancelled())
    assert len(set(calls)) == 1


@pytest.mark.parametrize(
    ("script", "limits", "says"),
    [
        ("fill-memory", ["--memory", "512m", "--memory-swap", "512m"], "Killed"),
        (
            "fill-disk",
            ["--mount", "type=tmpfs,destination=/workspace,tmpfs-size=64m,tmpfs-mode=1777"],
            "No space left on device",
        ),
    ],
)
def test_fills_what_it_is_given(trials: Trials, script: str, limits: list[str], says: str) -> None:
    run = trials.run(PI.manifest, trials.spec(PI.script(script)), limits=limits)

    assert says in "".join(run.lines)


def test_carries_no_more_than_an_output_holds(trials: Trials) -> None:
    run = trials.run(PI.manifest, trials.spec(PI.script("test-many-files")))

    check(run, PI.manifest, Finished())
    assert run.output
    sizes = {file.path: len(file.content or "") for file in run.output.changed_files}
    # 20 MB in all. A file past that is still named.
    whole = {f"{name}.txt": 4_000_000 for name in range(1, 6)}
    assert sizes == {**whole, "6.txt": 0}
