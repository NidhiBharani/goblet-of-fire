"""Pi, run headless in its JSON mode. docs/research/pi-headless.md has the facts this rests on."""

import json
import os
import re
import subprocess
from collections.abc import Iterator, Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter
from pydantic.alias_generators import to_camel

from contracts import MessageEvent, ToolCall, ToolResult, TrialSpec
from runner.adapter import (
    BudgetReached,
    Capability,
    Failed,
    Finished,
    HarnessAdapter,
    Report,
    SessionEvent,
    SettingName,
    Usage,
)
from runner.gateway import MODEL_CALL, ending_after, find_gateway_error
from runner.process import HarnessProcess, read_json_lines
from runner.trial import as_time, now

_PROVIDER = "gateway"
_COMMAND = ["pi", "--mode", "json", "--offline", "--no-session", "--no-approve"]
_PURPOSES: dict[str, Literal["files", "terminal"]] = {
    "read": "files",
    "write": "files",
    "edit": "files",
    "ls": "files",
    "find": "files",
    "grep": "files",
    "bash": "terminal",
}
_REFUSAL = "Provider finish_reason: content_filter"
_BAD_REQUEST = re.compile(r"4(?!08|29)\d\d\b")
"""A status that blames the request, and not one that asks to try again."""

_BY_GATEWAY = Capability(True, "gateway", "Set on every model call, the same for every harness.")
_NO_MEMORY = "Pi has no memory of its own that lasts from one session to the next."
_NOT_YET = "Pi has {}, but this adapter cannot choose them yet. It runs with Pi's own defaults."


class _Pi(BaseModel):
    """What Pi writes. It adds fields freely, and only those read here matter."""

    model_config = ConfigDict(alias_generator=to_camel, extra="ignore")


class _Block(_Pi):
    type: str
    text: str = ""
    thinking: str = ""


class _Usage(_Pi):
    input: int = 0
    output: int = 0
    cache_read: int = 0
    cache_write: int = 0


class _Message(_Pi):
    role: str
    content: str | list[_Block] = ""
    sections: dict[str, str | None] = {}
    stop_reason: str = ""
    error_message: str = ""
    usage: _Usage = _Usage()
    timestamp: int | None = None
    """When Pi made it, in milliseconds since 1970."""


class _MessageEnd(_Pi):
    type: Literal["message_end"]
    message: _Message


class _ToolStart(_Pi):
    type: Literal["tool_execution_start"]
    tool_call_id: str
    tool_name: str
    args: Any = None


class _ToolOutput(_Pi):
    content: list[_Block] = []


class _ToolEnd(_Pi):
    type: Literal["tool_execution_end"]
    tool_call_id: str
    tool_name: str
    result: _ToolOutput
    is_error: bool
    duration_ms: float | None = None


class _CompactionEnd(_Pi):
    type: Literal["compaction_end"]
    error_message: str = ""


class _Settled(_Pi):
    type: Literal["agent_settled"]


type _Event = _MessageEnd | _ToolStart | _ToolEnd | _CompactionEnd | _Settled
_EVENT = TypeAdapter[_Event](Annotated[_Event, Field(discriminator="type")])
_READ = {
    "message_end",
    "tool_execution_start",
    "tool_execution_end",
    "compaction_end",
    "agent_settled",
}


class Adapter(HarnessAdapter):
    def __init__(self) -> None:
        self._process = HarnessProcess()
        self._answer: str | None = None
        self._error = ""
        """What Pi said of its last model call, when it failed."""
        self._settled = False
        self._tools_running = 0
        self._last_result: ToolResult | None = None
        """The result that ended a round of tool calls, until Pi says when that was."""
        self._usage = Usage(steps=0, input_tokens=0, output_tokens=0)

    def capabilities(self) -> Mapping[SettingName, Capability]:
        return {
            "memory_mode": Capability(False, None, _NO_MEMORY),
            "skills": Capability(False, None, _NOT_YET.format("skills")),
            "tools": Capability(False, None, _NOT_YET.format("a choice of tools")),
            "step_budget": _BY_GATEWAY,
            "temperature": _BY_GATEWAY,
            "thinking_effort": _BY_GATEWAY,
            "max_output_tokens": _BY_GATEWAY,
        }

    def prepare(self, spec: TrialSpec, home: Path, workspace: Path) -> str:
        self._workspace = workspace
        folder = home / ".pi" / "agent"
        folder.mkdir(parents=True)
        self._models = folder / "models.json"
        model: dict[str, Any] = {"id": spec.settings.model}
        if spec.settings.max_output_tokens:
            model["maxTokens"] = spec.settings.max_output_tokens
        provider = {
            "baseUrl": spec.gateway_address,
            "api": "openai-completions",
            "apiKey": _literal(spec.trial_token),
            "models": [model],
        }
        self._models.write_text(json.dumps({"providers": {_PROVIDER: provider}}))
        settings = {
            "defaultProvider": _PROVIDER,
            "defaultModel": spec.settings.model,
            # The gateway has already tried again before it answers with an error.
            "retry": {"enabled": False},
        }
        (folder / "settings.json").write_text(json.dumps(settings))
        version = subprocess.run(
            ["pi", "--offline", "--version"],  # noqa: S607
            check=True,
            stdout=subprocess.PIPE,
            text=True,
        )
        return version.stdout.strip()

    def run_session(self, question: str) -> Iterator[SessionEvent]:
        lines = self._process.lines(_COMMAND, env=os.environ, cwd=self._workspace, stdin=question)
        for value in read_json_lines(lines):
            if value.get("type") in _READ:
                event = _EVENT.validate_python(value)
                yield from self._release_last_result(event)
                yield from self._translate(event)
        yield from self._release_last_result(None)

    def cancel(self) -> None:
        self._process.stop()

    def report(self) -> Report:
        return Report(self._ending(), self._usage)

    def collect(self) -> str | None:
        return self._answer

    def clean_up(self) -> None:
        self._process.stop()
        # It holds the trial's token.
        self._models.unlink(missing_ok=True)

    def _translate(self, event: _Event) -> Iterator[SessionEvent]:
        match event:
            case _MessageEnd(message=message):
                if message.role == "assistant":
                    self._count(message)
                yield from self._translate_message(message)
            case _ToolStart():
                self._tools_running += 1
                yield ToolCall(
                    type="tool_call",
                    time=now(),
                    call_id=event.tool_call_id or "none",
                    tool=event.tool_name or "none",
                    purpose_group=_PURPOSES.get(event.tool_name, "other"),
                    arguments=event.args,
                )
            case _ToolEnd():
                self._tools_running -= 1
                result = ToolResult(
                    type="tool_result",
                    time=now(),
                    call_id=event.tool_call_id or "none",
                    tool=event.tool_name or "none",
                    output=_text(event.result.content),
                    failed=event.is_error,
                    duration_ms=None if event.duration_ms is None else round(event.duration_ms),
                )
                if self._tools_running:
                    yield result
                else:
                    self._last_result = result
            case _CompactionEnd():
                # Pi asks for a summary of a long conversation. That is a model call too.
                self._error = event.error_message or self._error
            case _Settled():
                self._settled = True

    def _release_last_result(self, following: _Event | None) -> Iterator[SessionEvent]:
        """Pi asks the model again as soon as the last tool has ended, and its line may be read
        later than that. The end of a tool has no time, but the message Pi makes of it next does."""
        result, self._last_result = self._last_result, None
        if not result:
            return
        match following:
            case _MessageEnd(message=_Message(role="toolResult", timestamp=int(made))):
                ended = as_time(datetime.fromtimestamp(made / 1000, UTC))
                yield result.model_copy(update={"time": min(result.time, ended)})
            case _:
                yield result

    def _translate_message(self, message: _Message) -> Iterator[SessionEvent]:
        text = _text(message.content)
        if message.role == "system":
            parts = [text, *message.sections.values()]
            yield _message("system", "\n\n".join(part for part in parts if part))
        elif message.role == "user":
            yield _message("user", text)
        elif message.role == "assistant":
            blocks = [] if isinstance(message.content, str) else message.content
            reasoning = "".join(block.thinking for block in blocks)
            # One that only calls tools is told by its tool calls, and a failed one by its error.
            says_nothing = message.stop_reason in ("toolUse", "error", "aborted")
            if text or reasoning or not says_nothing:
                self._answer = text
                yield _message("assistant", text, reasoning or None)

    def _count(self, message: _Message) -> None:
        self._error = message.error_message if message.stop_reason == "error" else ""
        if self._error and self._error != _REFUSAL:
            return
        used = message.usage
        self._usage = Usage(
            steps=self._usage.steps + 1,
            input_tokens=self._usage.input_tokens + used.input + used.cache_read + used.cache_write,
            output_tokens=self._usage.output_tokens + used.output,
        )

    def _ending(self) -> Finished | BudgetReached | Failed:
        status = self._process.exit_status
        if status is not None and status < 0:
            return Failed("harness", "the harness process", f"Pi was ended by signal {-status}.")
        if status or not self._settled:
            says = f"Pi ended before it was done, with exit code {status}."
            return Failed("harness", "the harness process", says)
        if not self._error:
            return Finished()
        if error := find_gateway_error(self._error):
            return ending_after(error)
        if self._error == _REFUSAL:
            says = "The model refused the request: its reply was stopped by a content filter."
            return Failed("provider", MODEL_CALL, says)
        fault = "harness" if _BAD_REQUEST.match(self._error) else "provider"
        return Failed(fault, MODEL_CALL, self._error)


def _literal(key: str) -> str:
    """Pi reads $NAME in a key as a variable, and a leading ! as a command."""
    escaped = key.replace("$", "$$")
    return f"${escaped}" if escaped.startswith("!") else escaped


def _message(
    sender: Literal["system", "user", "assistant"], text: str, reasoning: str | None = None
) -> MessageEvent:
    return MessageEvent(type="message", time=now(), sender=sender, text=text, reasoning=reasoning)


def _text(content: str | list[_Block]) -> str:
    if isinstance(content, str):
        return content
    return "".join(block.text if block.type != "image" else "[image]" for block in content)
