# Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.

from typing import Annotated, Any, Literal
from pydantic import ConfigDict, Field, RootModel
from contracts.base import Contract
from enum import IntEnum


class WorkspacePath(RootModel[str]):
    root: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """


class StartingFile(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    content: str
    """
    The file's text, written as UTF-8.
    """


class Settings(Contract):
    """
    What the model gateway applies to every model call of a trial. Null leaves the model's own default.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    model: Annotated[str, Field(min_length=1)]
    """
    The model name asked for on the proxy link.
    """
    temperature: Annotated[float | None, Field(ge=0.0)]
    thinking_effort: Annotated[str | None, Field(min_length=1)]
    """
    One of the model's own levels, such as low or high.
    """
    max_output_tokens: Annotated[int | None, Field(ge=1)]


class Skill(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    name: Annotated[str, Field(min_length=1)]
    version: Annotated[str | None, Field(min_length=1)]
    """
    Null when the skill states none.
    """


class SessionStarted(Contract):
    """
    The first event of every session.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["session_started"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    session: Annotated[int, Field(ge=1)]
    """
    1 for the trial's first session.
    """
    harness_version: Annotated[str, Field(min_length=1)]
    """
    The version the harness itself reports.
    """
    settings: Settings


class SessionEnded(Contract):
    """
    The last event of every session.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["session_ended"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    session: Annotated[int, Field(ge=1)]
    """
    1 for the trial's first session.
    """
    reason: Literal["finished", "limit_reached", "error", "cancelled"]
    """
    A limit_reached or error event says more.
    """


class MessageEvent(Contract):
    """
    Something said in the conversation.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["message"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    sender: Literal["system", "user", "assistant"]
    """
    Who sent it: the harness's own instructions, the question, or the agent.
    """
    text: str
    """
    The full text.
    """
    reasoning: str | None
    """
    The model's visible reasoning, or null when the provider returned none.
    """


class ModelCall(Contract):
    """
    Written by the model gateway, never by an adapter. A token count or cost that is not known is null, never zero.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["model_call"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    settings_sent: Settings
    real_model: Annotated[str | None, Field(min_length=1)]
    """
    The model the proxy link says answered.
    """
    input_tokens: Annotated[int | None, Field(ge=0)]
    output_tokens: Annotated[int | None, Field(ge=0)]
    cost_usd: Annotated[float | None, Field(ge=0.0)]
    duration_ms: Annotated[int, Field(ge=0)]
    """
    The whole call, with its retries and its rate-limit wait.
    """
    rate_limit_wait_ms: Annotated[int, Field(ge=0)]
    """
    The part of the duration spent waiting on a rate limit.
    """
    retries: Annotated[int, Field(ge=0)]
    """
    Tries after the first.
    """
    ending: Literal[
        "answered",
        "refused_over_budget",
        "provider_fault",
        "refused_by_model",
        "context_limit_passed",
        "invalid_request",
        "cancelled",
    ]
    """
    How the call ended. A call refused over a budget never reached the model. An invalid request is one the harness wrote wrongly. A cancelled call was cut off by the harness, or by the end of the trial, before the reply was complete.
    """


class ToolCall(Contract):
    """
    The agent used a tool.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["tool_call"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    call_id: Annotated[str, Field(min_length=1)]
    """
    Joins the call to its result. The adapter makes one up when the harness has none.
    """
    tool: Annotated[str, Field(min_length=1)]
    """
    The harness's own name for the tool.
    """
    purpose_group: Literal["files", "terminal", "web_search", "code_execution", "other"]
    """
    What the tool is for, because names differ between harnesses.
    """
    arguments: Any
    """
    As the model gave them: usually an object, but any JSON value, such as text that could not be read as arguments.
    """


class ToolResult(Contract):
    """
    What a tool call gave back.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["tool_result"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    call_id: Annotated[str, Field(min_length=1)]
    """
    The call_id of its tool call.
    """
    tool: Annotated[str, Field(min_length=1)]
    """
    The harness's own name for the tool.
    """
    output: str
    """
    What the agent was shown.
    """
    failed: bool
    duration_ms: Annotated[int | None, Field(ge=0)]
    """
    Null when the harness does not report it.
    """


class MemoryLoaded(Contract):
    """
    Memory the harness gave the agent as a session started.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["memory_loaded"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    source: Annotated[str, Field(min_length=1)]
    """
    Where the harness keeps it, such as a file name.
    """
    text: str
    """
    The exact text loaded.
    """


class MemoryWritten(Contract):
    """
    One change to the harness's memory.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["memory_written"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    source: Annotated[str, Field(min_length=1)]
    """
    Where the harness keeps it, such as a file name.
    """
    before: str | None
    """
    Null when it is new.
    """
    after: str | None
    """
    Null when it was removed.
    """


class SkillOffered(Contract):
    """
    The skills the agent could see.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["skill_offered"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    skills: list[Skill]


class SkillUsed(Contract):
    """
    The agent opened a skill.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["skill_used"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    skill: Skill


class LimitReached(Contract):
    """
    The trial ran out of steps, tokens or time.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["limit_reached"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    limit: Literal["steps", "tokens", "time"]
    """
    Which limit.
    """
    value: Annotated[int, Field(ge=1)]
    """
    The limit itself: a number of steps, tokens or seconds.
    """
    step: Annotated[int, Field(ge=0)]
    """
    The step it happened on, counted in model calls.
    """


class ErrorEvent(Contract):
    """
    Something failed. A tool that fails is a tool_result, not an error.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["error"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    fault: Literal["harness", "provider", "container"]
    """
    Whose fault it was.
    """
    where: Annotated[str, Field(min_length=1)]
    """
    The part that failed, such as a model call or the workspace.
    """
    message: Annotated[str, Field(min_length=1)]
    """
    What failed, in plain words.
    """


class ExitCode(IntEnum):
    """
    How a trial container ended. Any other code is a fault of the container. Cancelled answers a stop signal: whoever sent it knows why, and if the platform did not, that is a fault of the container too.
    """

    finished = 0
    budget_reached = 10
    harness_error = 20
    cancelled = 143


class FileExists(Contract):
    """
    Passes when the file is there.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["file_exists"]
    name: Annotated[str, Field(min_length=1)]
    """
    What an author calls the check.
    """
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """


class FileContentEquals(Contract):
    """
    Passes when the file holds exactly the expected text.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["file_content_equals"]
    name: Annotated[str, Field(min_length=1)]
    """
    What an author calls the check.
    """
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    expected: str


class FileContentContains(Contract):
    """
    Passes when the expected text is somewhere in the file.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["file_content_contains"]
    name: Annotated[str, Field(min_length=1)]
    """
    What an author calls the check.
    """
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    expected: Annotated[str, Field(min_length=1)]


class FinalAnswerEquals(Contract):
    """
    Passes when the final answer is exactly the expected text.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["final_answer_equals"]
    name: Annotated[str, Field(min_length=1)]
    """
    What an author calls the check.
    """
    expected: str


class FinalAnswerContains(Contract):
    """
    Passes when the expected text is somewhere in the final answer.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["final_answer_contains"]
    name: Annotated[str, Field(min_length=1)]
    """
    What an author calls the check.
    """
    expected: Annotated[str, Field(min_length=1)]


class FinalAnswerMatches(Contract):
    """
    Passes when the pattern is found in the final answer.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["final_answer_matches"]
    name: Annotated[str, Field(min_length=1)]
    """
    What an author calls the check.
    """
    pattern: Annotated[str, Field(min_length=1)]
    """
    A regular expression.
    """


class OutputFile(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    content: str | None
    """
    The file's text, or null when it is not UTF-8 text or is too large to carry.
    """


class CheckResult(Contract):
    """
    What one check found. It is shown to an Engineer, the expected value included, and never enters a container.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    name: Annotated[str, Field(min_length=1)]
    """
    What an author calls the check.
    """
    looked_at: Annotated[str, Field(min_length=1)]
    """
    The file or answer it looked at.
    """
    expected: str
    """
    What it expected.
    """
    found: str | None
    """
    What it found, or null when there was nothing to look at.
    """
    outcome: Literal["passed", "failed", "could_not_run"]
    """
    A check that could not run, such as one with a bad pattern, is an error in the check and not a failure of the agent.
    """
    message: Annotated[str, Field(min_length=1)]
    """
    Why, in plain words.
    """


class TrialOutput(Contract):
    """
    What a trial left behind. The runner writes it to a file in the harness home when the session has ended.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    final_answer: str | None
    """
    The agent's last message, or null when it gave none.
    """
    changed_files: list[OutputFile]
    """
    Files in the workspace that are new or differ from the starting files.
    """
    removed_files: list[WorkspacePath]
    """
    Starting files that are gone.
    """


class GatewayError(Contract):
    """
    Why the model gateway did not answer a model call: what stands under error in the body, as in the OpenAI API. A harness passes it on, and its adapter reads the code. Some harnesses also read the message, so one about a budget must not sound like a passed context limit, as "token limit" does.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    message: Annotated[str, Field(min_length=1)]
    type: Annotated[str, Field(min_length=1)]
    param: str | None
    code: Literal[
        "step_budget_reached",
        "token_budget_reached",
        "provider_fault",
        "model_refused",
        "context_length_exceeded",
    ]


class HarnessManifest(Contract):
    """
    What each harness folder says about itself, in manifest.json. The image build and the seed read it, so a name and a version are typed once.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    name: Annotated[str, Field(pattern="^[a-z][a-z0-9-]*$")]
    """
    The name of its folder too.
    """
    version: Annotated[str, Field(min_length=1)]
    """
    The exact version its image installs.
    """
    image: Annotated[str, Field(pattern="^[a-z0-9][a-z0-9._/-]*$")]
    """
    Its runner image, without a tag.
    """


class TrialSpec(Contract):
    """
    Everything a trial container is given. It never says which config it runs, and holds no checks, expected values or answer.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    question: Annotated[str, Field(min_length=1)]
    """
    The prompt the agent is given.
    """
    starting_files: list[StartingFile]
    """
    The task version's files, written into the workspace before the session starts.
    """
    settings: Settings
    step_budget: Annotated[int, Field(ge=1)]
    """
    The most model calls the trial may make.
    """
    token_budget: Annotated[int, Field(ge=1)]
    """
    The most tokens the trial may use, over all its model calls.
    """
    time_limit_seconds: Annotated[int, Field(ge=1)]
    gateway_address: Annotated[str, Field(pattern="^https?://[^/]")]
    """
    The base address of the model gateway's OpenAI-compatible chat API.
    """
    trial_token: Annotated[str, Field(min_length=1)]
    """
    The key for the model gateway. It works for this trial only.
    """


class TraceEvent(
    RootModel[
        SessionStarted
        | SessionEnded
        | MessageEvent
        | ModelCall
        | ToolCall
        | ToolResult
        | MemoryLoaded
        | MemoryWritten
        | SkillOffered
        | SkillUsed
        | LimitReached
        | ErrorEvent
    ]
):
    root: Annotated[
        SessionStarted
        | SessionEnded
        | MessageEvent
        | ModelCall
        | ToolCall
        | ToolResult
        | MemoryLoaded
        | MemoryWritten
        | SkillOffered
        | SkillUsed
        | LimitReached
        | ErrorEvent,
        Field(discriminator="type"),
    ]
    """
    One entry in a trace. A container prints them as JSON lines on standard output (ADR-0004).
    """


class GradeRequest(Contract):
    """
    A task version's checks, and what a trial left behind for them to look at.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    checks: Annotated[
        list[
            Annotated[
                FileExists
                | FileContentEquals
                | FileContentContains
                | FinalAnswerEquals
                | FinalAnswerContains
                | FinalAnswerMatches,
                Field(discriminator="type"),
            ]
        ],
        Field(min_length=1),
    ]
    final_answer: str | None
    """
    Null when the trial ended without one.
    """
    files: list[OutputFile]
    """
    The files in the workspace that the checks may look at.
    """


class GradeResult(Contract):
    """
    The grading service's answer to a grade request.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    passed: bool
    """
    Whether the task's scoring rule was met: every check passed.
    """
    checks: Annotated[list[CheckResult], Field(min_length=1)]
    """
    One for each check, in the order of the request.
    """
