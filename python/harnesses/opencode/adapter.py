"""OpenCode in JSON mode. See docs/research/opencode-headless.md."""

import json
import os
import sqlite3
import subprocess
import tempfile
from collections.abc import Iterator, Mapping
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, JsonValue, TypeAdapter, ValidationError

from contracts import MessageEvent, Skill, SkillOffered, SkillUsed, ToolCall, ToolResult, TrialSpec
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
from runner.workspace import install_skills

_COMMAND = ["opencode", "run", "--format", "json", "--thinking", "--title", "Trial"]


class _Setting(BaseModel):
    support: Literal["yes", "no"]
    applied_by: Literal["adapter", "gateway"] | None = None
    reason: str


class _Entry(BaseModel):
    settings: dict[SettingName, _Setting]


class _Skill(BaseModel):
    name: str
    description: str | None = None


class _Metadata(BaseModel):
    name: str | None = None
    exit: int | None = None


class _Text(BaseModel):
    text: str


class _Cache(BaseModel):
    read: int
    write: int


class _Tokens(BaseModel):
    input: int
    output: int
    reasoning: int
    cache: _Cache


class _Step(BaseModel):
    reason: str
    tokens: _Tokens


class _Details(BaseModel):
    message: str = ""
    response_body: str = Field("", alias="responseBody")


class _Error(BaseModel):
    name: str
    data: _Details = _Details(responseBody="")


class _Body(BaseModel):
    error: dict[str, JsonValue]


class _Time(BaseModel):
    start: int
    end: int | None = None


class _State(BaseModel):
    status: Literal["running", "completed", "error"]
    input: dict[str, JsonValue]
    output: str = ""
    error: str = ""
    metadata: _Metadata = _Metadata()
    time: _Time


class _Tool(BaseModel):
    call_id: str = Field(alias="callID")
    tool: str
    state: _State

    @property
    def name(self) -> str:
        # OpenCode repairs an unknown tool call by routing it to its own invalid tool.
        original = self.state.input.get("tool")
        if self.tool == "invalid" and isinstance(original, str) and original:
            return original
        return self.tool

    def call(self) -> ToolCall:
        return ToolCall(
            type="tool_call",
            time=_at(self.state.time.start),
            call_id=self.call_id,
            tool=self.name,
            arguments=self.state.input,
            purpose_group=_purpose(self.name),
        )

    def result(self) -> ToolResult:
        end = self.state.time.end
        return ToolResult(
            type="tool_result",
            time=_at(end) if end else now(),
            call_id=self.call_id,
            tool=self.name,
            output=self.state.error or self.state.output,
            failed=self.state.status == "error"
            or self.tool == "invalid"
            or (self.tool == "bash" and self.state.metadata.exit != 0),
            duration_ms=end - self.state.time.start if end else None,
        )


def _at(milliseconds: int) -> str:
    return as_time(datetime.fromtimestamp(milliseconds / 1000, UTC))


def _purpose(tool: str) -> Literal["files", "terminal", "other"]:
    if tool in {"read", "write", "edit", "apply_patch", "grep", "glob", "list", "lsp"}:
        return "files"
    return "terminal" if tool == "bash" else "other"


def _in_progress(database: Path) -> Iterator[_Tool]:
    """The CLI only prints finished tools. Read those still running from OpenCode's parts."""
    if not database.is_file():
        return
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as connection:
        for (part,) in connection.execute(
            """SELECT data FROM part
               WHERE json_extract(data, '$.type') = 'tool'
                 AND json_extract(data, '$.state.status') = 'running'
               ORDER BY id"""
        ):
            yield _Tool.model_validate_json(part)


class Adapter(HarnessAdapter):
    def __init__(self) -> None:
        self._process = HarnessProcess()
        self._answer: str | None = None
        self._error: BudgetReached | Failed | None = None
        self._usage = Usage(steps=0, input_tokens=0, output_tokens=0)

    def capabilities(self) -> Mapping[SettingName, Capability]:
        entry = _Entry.model_validate_json(
            Path(__file__).with_name("capabilities.json").read_bytes()
        )
        return {
            name: Capability(setting.support == "yes", setting.applied_by, setting.reason)
            for name, setting in entry.settings.items()
        }

    def prepare(self, spec: TrialSpec, home: Path, workspace: Path) -> str:
        self._workspace = workspace
        self._command = [*_COMMAND, "--continue"] if spec.chat_turn > 1 else _COMMAND
        self._database = home / "opencode.db"
        instructions = workspace / "AGENTS.md"
        self._instructions = instructions.read_text() if instructions.is_file() else ""
        paths = [str(instructions)] if self._instructions else []
        if spec.instructions:
            profile = home / "instructions.md"
            profile.write_text(spec.instructions)
            paths.append(str(profile))
            self._instructions = "\n\n".join(filter(None, [self._instructions, spec.instructions]))
        folder = home / "skills"
        versions = install_skills(folder, spec)
        skill_paths = [str(folder)] if versions else []
        permissions: dict[str, str | dict[str, str]] = {
            "*": "allow",
            "webfetch": "deny",
            "websearch": "deny",
            "task": "deny",
        }
        if spec.skills.mode == "own_and_profile":
            skill_paths.append(str(workspace / ".opencode/skills"))
        elif spec.skills.mode == "off" or not versions:
            permissions["skill"] = "deny"
        else:
            permissions["skill"] = {"*": "deny", **dict.fromkeys(versions, "allow")}
        if spec.tools is not None:
            if "terminal" not in spec.tools:
                permissions["bash"] = "deny"
            if "files" not in spec.tools:
                for tool in ("read", "edit", "write", "apply_patch", "glob", "grep", "list", "lsp"):
                    permissions[tool] = "deny"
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
            "instructions": paths,
            "skills": {"paths": skill_paths},
            "share": "disabled",
            "snapshot": False,
            "lsp": False,
            "formatter": False,
            "permission": permissions,
        }
        self._env = {
            **os.environ,
            "OPENCODE_DB": str(self._database),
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
        # Ask OpenCode itself. Its list includes its built-in skill and resolves duplicates.
        # This command can exit before a pipe drains the entire built-in skill.
        with tempfile.TemporaryFile() as listing:
            subprocess.run(
                ["opencode", "debug", "skill"],  # noqa: S607
                env=self._env,
                cwd=workspace,
                check=True,
                stdout=listing,
            )
            listing.seek(0)
            available = TypeAdapter(list[_Skill]).validate_json(listing.read())
        self._skills = [
            Skill(name=s.name, version=versions.get(s.name))
            for s in available
            if s.description is not None
            and (spec.skills.mode == "own_and_profile" or s.name in versions)
        ]
        return version.stdout.strip()

    def run_session(self, question: str) -> Iterator[SessionEvent]:
        if self._instructions:
            yield _message("system", self._instructions)
        yield SkillOffered(type="skill_offered", time=now(), skills=self._skills)
        yield _message("user", question)
        lines = self._process.lines(
            self._command, env=self._env, cwd=self._workspace, stdin=question
        )
        text, reasoning = "", ""
        running: set[str] = set()
        for value in self._events(lines):
            if isinstance(value, _Tool):
                if value.call_id not in running:
                    running.add(value.call_id)
                    yield value.call()
                continue
            match value.get("type"):
                case "tool_use":
                    tool = _Tool.model_validate(value["part"])
                    if tool.call_id not in running:
                        yield tool.call()
                    running.discard(tool.call_id)
                    yield tool.result()
                    if (
                        tool.tool == "skill"
                        and tool.state.status == "completed"
                        and (name := tool.state.metadata.name)
                    ):
                        yield SkillUsed(
                            type="skill_used",
                            time=now(),
                            skill=next(
                                (s for s in self._skills if s.name == name),
                                Skill(name=name, version=None),
                            ),
                        )
                case "reasoning":
                    reasoning += _Text.model_validate(value["part"]).text
                case "text":
                    text += _Text.model_validate(value["part"]).text
                case "error":
                    self._error = _failure(_Error.model_validate(value["error"]))
                case "step_finish":
                    step = _Step.model_validate(value["part"])
                    tokens = step.tokens
                    self._usage = Usage(
                        steps=self._usage.steps + 1,
                        input_tokens=self._usage.input_tokens
                        + tokens.input
                        + tokens.cache.read
                        + tokens.cache.write,
                        output_tokens=self._usage.output_tokens + tokens.output + tokens.reasoning,
                    )
                    if text or reasoning:
                        self._answer = text
                        yield _message("assistant", text, reasoning or None)
                    text, reasoning = "", ""
                case _:
                    pass

    def _events(self, lines: Iterator[bytes]) -> Iterator[dict[str, Any] | _Tool]:
        # While a long tool holds up stdout, surface its start so a trial can be stopped.
        events = read_json_lines(lines)
        with ThreadPoolExecutor(max_workers=1) as reader:
            try:
                started = False
                while True:
                    pending = reader.submit(next, events, None)
                    while started and not pending.done():
                        try:
                            pending.result(timeout=0.2)
                        except TimeoutError:
                            yield from _in_progress(self._database)
                    event = pending.result()
                    if event is None:
                        break
                    if not started and event.get("type") == "step_start":
                        # The provider is now configured. Leave no key file for tools to read.
                        self._token.unlink(missing_ok=True)
                        started = True
                    yield event
                if started and self._process.exit_status:
                    yield from _in_progress(self._database)
            finally:
                self._process.stop()

    def cancel(self) -> None:
        self._process.stop()

    def report(self) -> Report:
        if self._error:
            return Report(self._error, self._usage)
        if self._process.exit_status or self._answer is None:
            return Report(
                Failed(
                    "harness",
                    "the harness process",
                    f"OpenCode stopped with status {self._process.exit_status}.",
                ),
                self._usage,
            )
        return Report(Finished(), self._usage)

    def collect(self) -> str | None:
        return self._answer

    def clean_up(self) -> None:
        self._process.stop()
        self._token.unlink(missing_ok=True)


def _failure(error: _Error) -> BudgetReached | Failed:
    try:
        body = _Body.model_validate_json(error.data.response_body)
    except ValidationError:
        pass
    else:
        if gateway := find_gateway_error(json.dumps(body.error)):
            return ending_after(gateway)
    if error.name == "APIError":
        return Failed("provider", MODEL_CALL, "OpenCode could not complete the model call.")
    if error.name == "ContentFilterError":
        return Failed("provider", MODEL_CALL, "The model refused the request.")
    return Failed("harness", "the harness process", error.name)


def _message(
    sender: Literal["system", "user", "assistant"], text: str, reasoning: str | None = None
) -> MessageEvent:
    return MessageEvent(type="message", time=now(), sender=sender, text=text, reasoning=reasoning)
