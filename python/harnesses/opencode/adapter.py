"""OpenCode in JSON mode. See docs/research/opencode-headless.md."""

import json
import os
import subprocess
from collections.abc import Iterator
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from contracts import MessageEvent, TrialSpec
from runner.adapter import Failed, Finished, HarnessAdapter, Report, SessionEvent, Usage
from runner.process import HarnessProcess, read_json_lines
from runner.trial import now

_COMMAND = ["opencode", "run", "--format", "json", "--thinking", "--title", "Trial"]


class _Text(BaseModel):
    text: str


class Adapter(HarnessAdapter):
    def __init__(self) -> None:
        self._process = HarnessProcess()
        self._answer: str | None = None
        self._usage = Usage(steps=0, input_tokens=0, output_tokens=0)

    def prepare(self, spec: TrialSpec, home: Path, workspace: Path) -> str:
        self._workspace = workspace
        self._token = home / "gateway-key"
        self._token.write_text(spec.trial_token)
        model = spec.settings.model
        provider = {
            "npm": "@ai-sdk/openai-compatible",
            "options": {
                "baseURL": spec.gateway_address,
                "apiKey": "{file:" + str(self._token) + "}",
            },
            "models": {model: {"name": model}},
        }
        config = {
            "model": f"gateway/{model}",
            "enabled_providers": ["gateway"],
            "provider": {"gateway": provider},
            "share": "disabled",
            "snapshot": False,
            "lsp": False,
            "formatter": False,
            "permission": {"*": "allow", "webfetch": "deny", "websearch": "deny", "task": "deny"},
        }
        self._env = {
            **os.environ,
            "OPENCODE_CONFIG_CONTENT": json.dumps(config),
            "OPENCODE_DISABLE_AUTOUPDATE": "1",
            "OPENCODE_DISABLE_MODELS_FETCH": "1",
            "OPENCODE_DISABLE_DEFAULT_PLUGINS": "1",
            "OPENCODE_DISABLE_LSP_DOWNLOAD": "1",
            "OPENCODE_DISABLE_PROJECT_CONFIG": "1",
            "OPENCODE_DISABLE_AUTOCOMPACT": "1",
        }
        version = subprocess.run(
            ["opencode", "--version"],  # noqa: S607
            env=self._env,
            check=True,
            stdout=subprocess.PIPE,
            text=True,
        )
        return version.stdout.strip()

    def run_session(self, question: str) -> Iterator[SessionEvent]:
        yield _message("user", question)
        lines = self._process.lines(_COMMAND, env=self._env, cwd=self._workspace, stdin=question)
        text, reasoning = "", ""
        for value in read_json_lines(lines):
            match value.get("type"):
                case "reasoning":
                    reasoning += _Text.model_validate(value["part"]).text
                case "text":
                    text += _Text.model_validate(value["part"]).text
                case "step_finish":
                    if text or reasoning:
                        self._answer = text
                        yield _message("assistant", text, reasoning or None)
                    text, reasoning = "", ""

    def cancel(self) -> None:
        self._process.stop()

    def report(self) -> Report:
        if self._process.exit_status or self._answer is None:
            return Report(
                Failed("harness", "the harness process", "OpenCode stopped."), self._usage
            )
        return Report(Finished(), self._usage)

    def collect(self) -> str | None:
        return self._answer

    def clean_up(self) -> None:
        self._process.stop()
        self._token.unlink(missing_ok=True)


def _message(
    sender: Literal["user", "assistant"], text: str, reasoning: str | None = None
) -> MessageEvent:
    return MessageEvent(type="message", time=now(), sender=sender, text=text, reasoning=reasoning)
