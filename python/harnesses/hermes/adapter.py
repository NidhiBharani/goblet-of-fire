"""Hermes as a library in a stoppable child. See docs/research/hermes-headless.md."""

import os
import sys
from collections.abc import Iterator, Mapping
from pathlib import Path

from pydantic import BaseModel, Field, TypeAdapter

from contracts import GatewayError, TrialSpec
from runner.adapter import (
    Capability,
    Failed,
    Finished,
    HarnessAdapter,
    Report,
    SessionEvent,
    SettingName,
    Usage,
)
from runner.gateway import MODEL_CALL, ending_after
from runner.process import HarnessProcess


class _Stamp(BaseModel):
    base_version: str = Field(alias="baseVersion")


class _Done(BaseModel):
    usage: Usage
    answer: str | None
    gateway_error: GatewayError | None = None
    provider_fault: str | None = None


_LINE = TypeAdapter[SessionEvent | _Done](SessionEvent | _Done)


class Adapter(HarnessAdapter):
    def __init__(self) -> None:
        self._process = HarnessProcess()
        self._done: _Done | None = None
        self._spec: TrialSpec | None = None

    def capabilities(self) -> Mapping[SettingName, Capability]:
        gateway = Capability(True, "gateway", "Applied by the gateway to every call.")
        return {
            "memory_mode": Capability(True, "adapter", "Bounded notes in MEMORY.md.", 2200),
            "tools": Capability(True, "adapter", "Local toolsets, without web search."),
            "skills": Capability(True, "adapter", "Skills in the trial home."),
            "step_budget": gateway,
            "temperature": gateway,
            "thinking_effort": gateway,
            "max_output_tokens": gateway,
        }

    def prepare(self, spec: TrialSpec, home: Path, workspace: Path) -> str:
        self._spec = spec
        self._workspace = workspace
        self._home = home / ".hermes"
        self._home.mkdir(exist_ok=True)
        return _Stamp.model_validate_json(
            Path("/opt/hermes/install-stamp.json").read_bytes()
        ).base_version

    def run_session(self, question: str) -> Iterator[SessionEvent]:
        if self._spec is None:
            raise RuntimeError("Prepare the harness first.")
        env = {
            **os.environ,
            "HERMES_HOME": str(self._home),
            "HERMES_YOLO_MODE": "1",
            "PYTHONPATH": "/opt/hermes:/opt/hermes/.venv/lib/python3.14/site-packages",
        }
        spec = self._spec.model_copy(update={"question": question})
        lines = self._process.lines(
            [sys.executable, "-P", str(Path(__file__).with_name("session.py"))],
            env=env,
            cwd=self._workspace,
            stdin=spec.model_dump_json(),
        )
        for line in lines:
            event = _LINE.validate_json(line)
            if isinstance(event, _Done):
                self._done = event
            else:
                yield event

    def cancel(self) -> None:
        self._process.stop()

    def report(self) -> Report:
        if self._done and self._process.exit_status == 0:
            if self._done.gateway_error:
                return Report(ending_after(self._done.gateway_error), self._done.usage)
            if self._done.provider_fault:
                return Report(
                    Failed("provider", MODEL_CALL, self._done.provider_fault), self._done.usage
                )
            return Report(Finished(), self._done.usage)
        return Report(
            Failed(
                "harness",
                "the harness process",
                f"Hermes exited with status {self._process.exit_status}.",
            ),
            Usage(0, 0, 0),
        )

    def collect(self) -> str | None:
        return self._done.answer if self._done else None

    def clean_up(self) -> None:
        self._process.stop()
        self._spec = None
