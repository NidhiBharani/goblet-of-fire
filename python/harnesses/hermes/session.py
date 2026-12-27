"""One library call. Only our event stream may reach the runner's standard output."""

import json
import socket
import sys
import time
from contextlib import redirect_stdout, suppress
from importlib import import_module
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import TypeAdapter

from contracts import (
    MemoryLoaded,
    MemoryWritten,
    MessageEvent,
    Skill,
    SkillOffered,
    SkillUsed,
    ToolCall,
    ToolResult,
    TrialSpec,
)
from runner.adapter import SessionEvent
from runner.gateway import find_gateway_error
from runner.trial import now
from runner.workspace import Workspace, install_skills


def emit(event: SessionEvent) -> None:
    print(event.model_dump_json(), file=sys.__stdout__, flush=True)


def message(
    sender: Literal["assistant", "user", "system"], text: str, reasoning: str | None = None
) -> None:
    emit(MessageEvent(type="message", time=now(), sender=sender, text=text, reasoning=reasoning))


_PURPOSES: dict[str, Literal["files", "terminal", "code_execution"]] = {
    "read_file": "files",
    "write_file": "files",
    "patch": "files",
    "search_files": "files",
    "terminal": "terminal",
    "process_manage": "terminal",
    "execute_code": "code_execution",
}


def _offered(prompt: str) -> dict[str, Skill]:
    """Hermes filters the installed skills and may compact whole categories to names."""
    index = prompt.partition("<available_skills>")[2].partition("</available_skills>")[0]
    names: list[str] = []
    for row in index.splitlines():
        if row.lstrip().startswith("- "):
            names.append(row.strip()[2:].partition(":")[0])
        elif "[names only]: " in row:
            names.extend(row.partition("[names only]: ")[2].split(", "))
    versions: dict[str, str] = {}
    parse = import_module("agent.skill_utils").parse_frontmatter
    for file in (Path.home() / ".hermes" / "skills").rglob("SKILL.md"):
        fields, _ = parse(file.read_text())
        if fields.get("version"):
            versions[fields.get("name", file.parent.name)] = str(fields["version"])
    return {name: Skill(name=name, version=versions.get(name)) for name in names}


class Conversation:
    """Observe each exchange before Hermes converts it to display text."""

    def __init__(self, spec: TrialSpec) -> None:
        self.spec = spec
        self._memory: dict[str, str | None] = {}
        self._reported: set[str] = set()
        self._completed: dict[str, tuple[str, str, str]] = {}
        self._started: dict[str, float] = {}
        home = Path.home() / ".hermes"
        toolsets = (
            ["file", "terminal", "code_execution"]
            if spec.tools is None
            else ["file" if tool == "files" else tool for tool in spec.tools]
        )
        if spec.memory.on:
            Workspace(home / "memories", spec.memory.files).write_starting_files()
            toolsets.append("memory")
        if spec.skills.mode == "own_and_profile":
            import_module("tools.skills_sync").sync_skills(quiet=True)
        if spec.skills.mode != "off":
            toolsets.append("skills")
        self._versions = install_skills(home / "skills", spec)
        self._skills: dict[str, Skill] = {}
        self.agent = import_module("run_agent").AIAgent(
            model=spec.settings.model,
            provider="custom",
            api_mode="chat_completions",
            base_url=spec.gateway_address,
            api_key=spec.trial_token,
            quiet_mode=True,
            tool_start_callback=self._start,
            tool_complete_callback=self._complete,
            skip_background_review=True,
            enabled_toolsets=toolsets,
            skip_memory=not spec.memory.on,
            ephemeral_system_prompt=spec.instructions or None,
        )
        if not toolsets:
            self.agent.tools = []
            self.agent.valid_tool_names = set()
        # Both pinned releases route streaming chat through this boundary (turn_api_call.py).
        self._chat = self.agent._interruptible_streaming_api_call
        self.agent._interruptible_streaming_api_call = self._observe
        self._first = True
        self._reasoning: str | None = None

    def _start(self, call_id: str, name: str, arguments: dict[str, Any]) -> None:
        self._started[call_id] = time.monotonic()
        emit(
            ToolCall(
                type="tool_call",
                time=now(),
                call_id=call_id,
                tool=name,
                purpose_group=_PURPOSES.get(name, "other"),
                arguments=arguments,
            )
        )

    def _complete(self, call_id: str, name: str, arguments: dict[str, Any], result: str) -> None:
        self._completed[call_id] = (name, json.dumps(arguments, sort_keys=True), result)
        elapsed = time.monotonic() - self._started.pop(call_id)
        failed, _ = import_module("agent.display")._detect_tool_failure(name, result)
        emit(
            ToolResult(
                type="tool_result",
                time=now(),
                call_id=call_id,
                tool=name,
                duration_ms=round(elapsed * 1000),
                output=result,
                failed=failed,
            )
        )

        if name == "skill_view" and not failed and (skill := arguments.get("name")):
            emit(
                SkillUsed(
                    type="skill_used",
                    time=now(),
                    skill=self._skills.get(skill) or Skill(name=skill, version=None),
                )
            )
        self._read_memory()

    def _read_memory(self) -> None:
        if not self.spec.memory.on:
            return
        # Hermes writes each batch atomically. Take the snapshot before the next
        # tool can replace it, including changes made outside the memory tool.
        folder = Path.home() / ".hermes" / "memories"
        for name in ("MEMORY.md", "USER.md"):
            file = folder / name
            text = file.read_text() if file.is_file() and not file.is_symlink() else None
            if name not in self._memory:
                emit(MemoryLoaded(type="memory_loaded", time=now(), source=name, text=text or ""))
            elif self._memory[name] != text:
                emit(
                    MemoryWritten(
                        type="memory_written",
                        time=now(),
                        source=name,
                        before=self._memory[name],
                        after=text,
                    )
                )
            self._memory[name] = text

    def _rejections(self, messages: list[dict[str, Any]]) -> None:
        # turn_tool_validation rejects unknown names before the execution callbacks.
        # Their calls and results still appear in the history sent back to the model.
        calls: dict[str, dict[str, Any]] = {}
        for item in messages:
            if item["role"] == "assistant":
                batch: list[dict[str, Any]] = item.get("tool_calls") or []
                calls.update({c["id"]: c["function"] for c in batch})
            if item["role"] != "tool":
                continue
            call_id = item["tool_call_id"]
            if call_id in self._reported or call_id not in calls:
                continue
            call = calls[call_id]
            name = call["name"] or "unknown"
            args = call["arguments"]
            with suppress(TypeError, ValueError):
                args = json.loads(args)
            # Some providers require rewritten ids. Match each callback to at most
            # one history entry, including repeated calls with identical arguments.
            signature = (name, json.dumps(args, sort_keys=True), item["content"])
            original = (
                call_id
                if call_id in self._completed
                else next(
                    (key for key, value in self._completed.items() if value == signature), None
                )
            )
            if original is not None:
                del self._completed[original]
                self._reported.update((original, call_id))
                continue
            if call_id not in self._started:
                self._start(call_id, name, args)
            self._reported.add(call_id)
            emit(
                ToolResult(
                    type="tool_result",
                    time=now(),
                    call_id=call_id,
                    tool=name,
                    duration_ms=None,
                    output=item["content"],
                    failed=True,
                )
            )

    def _observe(self, request: dict[str, Any], **options: object) -> object:
        if self._first:
            self._first = False
            self._read_memory()
            for part in request["messages"]:
                if part["role"] == "system":
                    message("system", part["content"])
                    if self.spec.skills.mode != "off":
                        self._skills.update(_offered(part["content"]))
            for name, version in self._versions.items():
                if name in self._skills:
                    self._skills[name] = Skill(name=name, version=version)
            emit(SkillOffered(type="skill_offered", time=now(), skills=list(self._skills.values())))
            message("user", self.spec.question)
        else:
            self._rejections(request["messages"])
        try:
            response = self._chat(request, **options)
        except Exception as error:
            # The SDK's body is structured. Its display text uses Python quoting and
            # Hermes would otherwise retry, compress context or lose the gateway code.
            body: dict[str, Any] | str = getattr(error, "body", None) or {}
            if isinstance(body, dict):
                body = body.get("error", body)
            problem = find_gateway_error(json.dumps(body, default=str))
            if problem:
                self._end(None, gateway_error=problem.model_dump())
            else:
                self._end(None, provider_fault="The provider could not answer the model call.")
            raise SystemExit(0) from None
        if response.choices[0].finish_reason == "content_filter":
            self._end(None, provider_fault="The model refused the request.")
            raise SystemExit(0)
        reply = response.choices[0].message
        self._reasoning = getattr(reply, "reasoning_content", None) or None
        if reply.tool_calls and (reply.content or self._reasoning):
            message("assistant", reply.content or "", self._reasoning)
        return response

    def run(self) -> None:
        history = Path.home() / ".hermes" / "chat.json"
        previous: list[dict[str, object]] = []
        if self.spec.chat_turn > 1:
            previous = TypeAdapter(list[dict[str, object]]).validate_json(history.read_bytes())
            # Earlier replies reported their own tool calls. Repeated, they look rejected.
            self._reported.update(str(m["tool_call_id"]) for m in previous if m["role"] == "tool")
        result = self.agent.run_conversation(self.spec.question, conversation_history=previous)
        if self.spec.chat_turn:
            history.write_text(json.dumps(result["messages"]))
        if result.get("failed"):
            raise RuntimeError("Hermes could not finish the conversation")
        answer = result["final_response"]
        message("assistant", answer, self._reasoning)
        self._end(answer)

    def _end(self, answer: str | None, **fault: object) -> None:
        print(
            json.dumps(
                {
                    "answer": answer,
                    **fault,
                    "usage": {
                        "steps": self.agent.session_api_calls,
                        "input_tokens": self.agent.session_input_tokens,
                        "output_tokens": self.agent.session_output_tokens,
                    },
                }
            ),
            file=sys.__stdout__,
            flush=True,
        )


def gateway_only(address: str) -> None:
    """Restrict the library's own network calls, including background threads."""
    url = urlsplit(address)
    port = url.port or (443 if url.scheme == "https" else 80)
    endpoints = {addr[:2] for *_, addr in socket.getaddrinfo(url.hostname, port)}

    def audit(event: str, args: tuple[Any, ...]) -> None:
        if event == "socket.getaddrinfo":
            if args[0] == url.hostname or (args[0], port) in endpoints:
                return
        elif event == "socket.connect":
            if args[0].family == socket.AF_UNIX:
                return
            if args[1][:2] in endpoints:
                print("Connecting to the model gateway.", file=sys.stderr)
                return
        else:
            return
        print("Blocked a non-gateway connection.", file=sys.stderr)
        raise PermissionError("Only the model gateway is available.")

    sys.addaudithook(audit)


if __name__ == "__main__":
    spec = TrialSpec.model_validate_json(sys.stdin.buffer.read())
    gateway_only(spec.gateway_address)
    with redirect_stdout(sys.stderr), import_module("agent.model_metadata_http").offline():
        Conversation(spec).run()
