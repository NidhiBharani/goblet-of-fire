"""Protocol v1 through the real loader, subprocess pipes and outer trial contract."""

import json
import threading
from pathlib import Path

import pytest

from adapter_kit.trials import REPO
from contracts import ExitCode, HarnessManifest, TrialOutput, TrialSpec
from runner import harnesses
from runner.adapter import AdapterFactory, BudgetReached, Failed
from runner.trial import Trial

EXAMPLE = REPO / "docs" / "examples" / "stdio"
ECHO = EXAMPLE / "process" / "echo"


def spec() -> TrialSpec:
    source = REPO / "packages" / "contracts" / "examples" / "TrialSpec.json"
    return TrialSpec.model_validate(json.loads(source.read_text())["valid"]["every setting given"])


@pytest.fixture
def folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(harnesses, "HARNESSES", tmp_path)
    root = tmp_path / "stdio"
    root.mkdir()
    return root


def load(folder: Path, *args: str) -> tuple[HarnessManifest, AdapterFactory]:
    manifest = json.loads((EXAMPLE / "manifest.json").read_text())
    manifest["command"] = list(args)
    (folder / "manifest.json").write_text(json.dumps(manifest))
    return harnesses.find_harness()


def script(folder: Path, run: str) -> AdapterFactory:
    # Use the example for discovery, then exercise an independent executable for each result.
    file = folder / "fixture"
    file.write_text(
        '#!/bin/sh\nIFS= read -r request\ncase "$request" in\n'
        f'  *describe*) printf "%s\\n" "$request" | "{ECHO}";;\n'
        f"  *) {run};;\nesac\n"
    )
    file.chmod(0o700)
    return load(folder, str(file))[1]


def test_non_python_executable_through_trial(
    folder: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    manifest, factory = load(folder, str(ECHO))
    assert len(factory().capabilities()) == 7
    home, workspace = folder / "home", folder / "workspace"
    home.mkdir()
    workspace.mkdir()
    trial = spec()
    trial.question = 'A line break\nthen a quote " and a Unicode character π'
    output = home / "answer"
    assert Trial(manifest, factory, trial).run(home, workspace, output) == ExitCode.finished
    assert TrialOutput.model_validate_json(output.read_bytes()).final_answer == trial.question
    lines = capsys.readouterr().out
    assert trial.trial_token not in lines
    events = [json.loads(line) for line in lines.splitlines()]
    assert [event["type"] for event in events] == ["session_started", "message", "session_ended"]
    assert events[1]["text"] == trial.question
    assert events[0]["harness_version"] == manifest.version


RESULT = (
    '{"type":"result","ending":"finished","answer":null,'
    '"usage":{"steps":1,"input_tokens":2,"output_tokens":3}}'
)


@pytest.mark.parametrize(
    "run",
    [
        "exit 0",
        "exit 42",
        "echo invalid",
        """echo '{"type":"model_call"}'""",
        f"echo '{RESULT}'; echo '{RESULT}'",
        f"echo '{RESULT}'; exit 9",
        f"printf '%s' '{RESULT}'",
        f"echo '{RESULT.replace('null', json.dumps(spec().trial_token))}'",
        f"echo '{RESULT.replace('finished', 'provider')}'",
    ],
)
def test_invalid_reply_cannot_pass(folder: Path, run: str) -> None:
    adapter = script(folder, run)()
    trial = spec()
    adapter.prepare(trial, folder, folder)
    assert list(adapter.run_session(trial.question)) == []
    failure = adapter.report().ending
    assert isinstance(failure, Failed) and failure.fault == "harness"
    assert trial.trial_token not in failure.message
    assert adapter.collect() is None
    adapter.clean_up()


@pytest.mark.parametrize("limit", ["steps", "tokens"])
def test_budget_ending(folder: Path, limit: str) -> None:
    adapter = script(folder, f"echo '{RESULT.replace('finished', limit)}'")()
    adapter.prepare(spec(), folder, folder)
    assert list(adapter.run_session("question")) == []
    report = adapter.report()
    assert isinstance(report.ending, BudgetReached) and report.ending.limit == limit
    assert report.usage.input_tokens == 2 and report.usage.output_tokens == 3
    adapter.clean_up()


def test_cancel_during_stream(folder: Path) -> None:
    event = (
        '{"type":"message","sender":"assistant","text":"started",'
        '"time":"2026-01-01T00:00:00Z","reasoning":null}'
    )
    adapter = script(folder, f"echo '{event}'; sleep 30")()
    adapter.prepare(spec(), folder, folder)
    stream = adapter.run_session("question")
    assert next(stream).type == "message"
    cancel = threading.Thread(target=adapter.cancel)
    cancel.start()
    cancel.join(timeout=6)
    assert not cancel.is_alive()
    assert list(stream) == []
    adapter.cancel()
    assert isinstance(adapter.report().ending, Failed)
    adapter.clean_up()
