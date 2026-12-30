# Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.

from typing import Annotated, Any, Literal, cast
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
    cached_input_tokens: Annotated[int | None, Field(ge=0)] = None
    """
    Provider-reported subset of input_tokens served from cache. Absent or null when unreported.
    """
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
    session: Annotated[int, Field(ge=1)] = 1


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
    session: Annotated[int, Field(ge=1)] = 1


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
    session: Annotated[int, Field(ge=1)] = 1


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
    session: Annotated[int, Field(ge=1)] = 1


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
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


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
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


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
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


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
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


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
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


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
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


class OutputFile(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    size: Annotated[int | None, Field(ge=0)] = None
    sha256: Annotated[str | None, Field(pattern="^[0-9a-f]{64}$")] = None
    """
    SHA-256 of the original bytes when the body is omitted and readable.
    """
    omitted: Literal["too_large", "not_text"] | None = None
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


class TaskGroup(Contract):
    """
    Tasks that belong together, by one way of grouping them.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    grouping: Annotated[str, Field(min_length=1)]
    """
    What the tasks are grouped by, such as agent, grader type or what a task measures.
    """
    group: Annotated[str, Field(min_length=1)]
    """
    The group's id, such as one agent's.
    """


class ComparedTrial(Contract):
    """
    What a comparison needs to know of one trial. Only its result can change a verdict.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    result: Literal["passed", "failed", "awaiting_diagnosis", "not_scored"]
    """
    How its trial result counts. Failed: awaiting diagnosis is told apart from the other failures, because it can be left out. Not scored is left out of the pass rate.
    """
    cost_usd: Annotated[float | None, Field(ge=0.0)]
    """
    What the agent's model calls cost, without the judge's. Null when it is not known, never zero.
    """
    duration_ms: Annotated[int, Field(ge=0)]
    """
    Its model and tool time, already without waiting in the queue or on a rate limit.
    """
    tokens: Annotated[int | None, Field(ge=0)]
    """
    The input and output tokens of the agent's model calls. Null when they are not known, never zero.
    """


class TooFewMainTasks(Contract):
    """
    Too few main tasks were left to compare.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["too_few_main_tasks"]
    main_tasks: Annotated[int, Field(ge=0)]
    """
    How many there were.
    """
    needed: Annotated[int, Field(ge=1)]
    """
    How many a verdict needs.
    """
    fix: Annotated[str, Field(min_length=1)]
    """
    What would fix it, in words.
    """


class TooManyUnscored(Contract):
    """
    Too large a share of one config's trials was not scored.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["too_many_unscored"]
    config: Annotated[str, Field(min_length=1)]
    """
    The config's id, which can be the baseline's.
    """
    unscored: Annotated[int, Field(ge=1)]
    """
    Its trials that were not scored, and those left out while they await diagnosis.
    """
    trials: Annotated[int, Field(ge=1)]
    """
    All its trials.
    """
    share: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The first divided by the second.
    """
    maximum: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The largest share the request allows.
    """
    fix: Annotated[str, Field(min_length=1)]
    """
    What would fix it, in words.
    """


class FlipsIfMissingFailed(Contract):
    """
    The verdict would be another one if every trial that was not scored had failed.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["flips_if_missing_failed"]
    verdict: Literal["better", "worse", "inconclusive", "same"]
    """
    The verdict without them.
    """
    verdict_if_failed: Literal["better", "worse", "inconclusive", "same"]
    """
    The verdict with each of them, in every config, counted as a failure.
    """
    fix: Annotated[str, Field(min_length=1)]
    """
    What would fix it, in words.
    """


class ExperimentCancelled(Contract):
    """
    The experiment was cancelled.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["cancelled"]
    fix: Annotated[str, Field(min_length=1)]
    """
    What would fix it, in words.
    """


class GroupNotPlanned(Contract):
    """
    No verdict was planned for this group, or for the whole comparison, before the run.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["not_planned"]
    fix: Annotated[str, Field(min_length=1)]
    """
    What would fix it, in words.
    """


class FailedCount(Contract):
    """
    How many of the scored trials failed.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    failed: Annotated[int, Field(ge=0)]
    """
    Failed trials.
    """
    scored: Annotated[int, Field(ge=1)]
    """
    Scored trials.
    """


class Interval(Contract):
    """
    The interval around the headline.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    level: Annotated[float, Field(gt=0.0, lt=1.0)]
    """
    The confidence level: that of the comparison's Holm step, or the one asked for when no verdict was planned.
    """
    low: Annotated[float, Field(ge=-1.0, le=1.0)]
    """
    The lower limit.
    """
    high: Annotated[float, Field(ge=-1.0, le=1.0)]
    """
    The upper limit.
    """


class OtherTasksResult(Contract):
    """
    The other tasks as one line. They only check that nothing else got worse, so they have no verdict.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    tasks: Annotated[int, Field(ge=1)]
    """
    How many other tasks were compared.
    """
    baseline_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean of the tasks' pass rates.
    """
    config_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean of the tasks' pass rates.
    """
    difference: Annotated[float, Field(ge=-1.0, le=1.0)]
    """
    The mean of the tasks' differences.
    """


class TaskPassRate(Contract):
    """
    One side's pass rate on one task.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    passed: Annotated[int, Field(ge=0)]
    """
    Passed trials.
    """
    scored: Annotated[int, Field(ge=1)]
    """
    Scored trials.
    """
    pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    Passed trials divided by scored trials.
    """


class ScoredCount(Contract):
    """
    How many of one side's trials on one task were scored.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    scored: Annotated[int, Field(ge=0)]
    """
    Scored trials.
    """
    trials: Annotated[int, Field(ge=0)]
    """
    All its trials.
    """


class ChangesFromBaseline(Contract):
    """
    One config's figures minus the baseline's on the same tasks, each as it is given. Null when either is missing.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    pass_rate: Annotated[float | None, Field(ge=-1.0, le=1.0)]
    """
    Of the pass rate over all the tasks.
    """
    main_pass_rate: Annotated[float | None, Field(ge=-1.0, le=1.0)]
    """
    Of the pass rate over the main tasks.
    """
    other_pass_rate: Annotated[float | None, Field(ge=-1.0, le=1.0)]
    """
    Of the pass rate over the other tasks.
    """
    cost_per_trial_usd: float | None
    """
    Of the cost per trial.
    """
    cost_per_passed_task_usd: float | None
    """
    Of the cost per passed task.
    """
    median_duration_ms: float | None
    """
    Of the median time.
    """
    tokens_per_trial: float | None
    """
    Of the tokens per trial.
    """


class PassRateInterval(Contract):
    """
    A bounded rate interval. Reliability uses Wilson limits. A config's pass rate uses resamples of tasks, then of trials within each task. When every task passed every trial, or none did, the resamples would show no doubt, so the other limit is about 3 divided by the number of tasks away. It always holds the pass rate.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    level: Annotated[float, Field(gt=0.0, lt=1.0)]
    """
    The confidence level asked for. No correction applies, because this pass rate decides nothing.
    """
    low: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The lower limit.
    """
    high: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The upper limit.
    """


class MissingPassRate(Contract):
    """
    A pass rate that cannot be given. It is not zero.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    state: Literal["missing"]
    reason: Literal["no_task_mostly_scored"]
    """
    No task has more than half of the config's trials scored.
    """


class FigureInterval(Contract):
    """
    The interval around a secondary figure, in the figure's own unit, from resamples of tasks, then of trials within each task. It always holds the figure.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    level: Annotated[float, Field(gt=0.0, lt=1.0)]
    """
    The confidence level asked for. No correction applies, because these figures decide nothing.
    """
    low: Annotated[float, Field(ge=0.0)]
    """
    The lower limit.
    """
    high: Annotated[float | None, Field(ge=0.0)]
    """
    The upper limit. Null when there is none: so few trials passed that too many resamples hold no passed trial. Only the cost per passed task can have none.
    """


class MissingFigure(Contract):
    """
    A figure that cannot be given. It is not zero.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    state: Literal["missing"]
    reason: Literal["unknown", "no_scored_trial", "no_passed_trial"]
    """
    Unknown when a trial's cost or tokens are not known. When there was no scored trial, or none that passed, that is the reason, whatever is known of their cost.
    """


class GroupPassRate(Contract):
    """
    One config's pass rate on one group.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    group: Annotated[str, Field(min_length=1)]
    """
    The group's id.
    """
    pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean of the tasks' pass rates.
    """


class ComparisonMethod(Contract):
    """
    How the figures were worked out, so that they can be named and repeated.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    test: Literal["paired_permutation"]
    """
    The test behind the p-value: two-sided, on the mean of the main tasks' differences.
    """
    correction: Literal["holm"]
    """
    How the p-values are corrected for several comparisons. With m comparisons, the interval of the k-th smallest p-value has the level 1 - (1 - level) / (m - k + 1).
    """
    comparisons: Annotated[int, Field(ge=0)]
    """
    How many planned comparisons the correction counts, those of one group included. Zero for an exploratory request.
    """
    resamples: Annotated[int, Field(ge=1)]
    """
    How many resamples of tasks, then of trials within each task, the interval comes from.
    """
    seed: Annotated[int, Field(ge=0)]
    """
    The seed of the request.
    """


class SampleSizeRequest(Contract):
    """
    The size of a plan and the two pass rates it should tell apart, for the grading service to say how many main tasks that takes.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    tasks: Annotated[int, Field(ge=0, le=2000)]
    """
    The main tasks the plan has. Zero while none is chosen. The most is also the most the planner tries.
    """
    trials: Annotated[int, Field(ge=1, le=1000)]
    """
    Trials per main task, for each config.
    """
    configs: Annotated[int, Field(ge=2, le=1000)]
    """
    The configs that run, the baseline included.
    """
    comparisons: Annotated[int, Field(ge=1, le=100)]
    """
    The planned comparisons. Each one more raises the bar for a verdict.
    """
    baseline_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean pass rate of the baseline over the main tasks, such as 0.95.
    """
    expected_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean pass rate expected of the config compared with it, such as 0.99.
    """
    variation: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    How much the change varies between tasks, as a standard deviation. Zero when every task changes by the same amount.
    """
    level: Annotated[float, Field(gt=0.0, le=0.99)]
    """
    The confidence level of the experiment, such as 0.95.
    """
    seed: Annotated[int, Field(ge=0)]
    """
    Where the random numbers start. The same request with the same seed gives the same result.
    """


class DetectableGap(Contract):
    """
    The smallest change from the baseline pass rate that a plan would find, to a whole point. It goes the way of the expected pass rate, or the other way when the pass rate has no room left on that side.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The pass rate the other config would need.
    """
    difference: Annotated[float, Field(ge=-1.0, le=1.0)]
    """
    That pass rate minus the baseline's.
    """


class SampleSizeApproximation(Contract):
    """
    The figures of the Run size sheet (docs/prd/run-size.md), from formulas and not from simulated runs. They stand beside the answer and never replace it.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    interval_half_width: Annotated[float | None, Field(ge=0.0)]
    """
    How far the interval would reach either side of the measured difference, at the strictest step of the Holm method. Null with no main task.
    """
    detectable: bool
    """
    Whether the plan's main tasks would show the gap at least 80% of the time.
    """
    tasks_required: int | Literal["no_gap"]
    """
    The main tasks it takes, or no_gap when the two pass rates are equal.
    """
    tasks_required_with_twice_the_trials: int | Literal["no_gap"]
    """
    The same with twice the trials per task.
    """
    tasks_required_with_half_the_variation: int | Literal["no_gap"]
    """
    The same with the change spread more evenly: half the variation.
    """
    largest_hidden_difference: Annotated[float | None, Field(ge=0.0)]
    """
    The difference that could still be hidden when no task differs: 3 / tasks. Null with no main task.
    """


class SampleSizeMethod(Contract):
    """
    How the simulated answer was worked out, so that it can be named and repeated.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    test: Literal["paired_permutation"]
    """
    The test that each simulated run applies: two-sided, on the mean of the main tasks' differences.
    """
    power: Annotated[float, Field(gt=0.0, le=1.0)]
    """
    The share of runs that must find the gap, in its own direction.
    """
    runs: Annotated[int, Field(ge=1)]
    """
    Simulated runs for each number of tasks tried.
    """
    most_tasks: Annotated[int, Field(ge=1)]
    """
    The most main tasks tried.
    """
    seed: Annotated[int, Field(ge=0)]
    """
    The seed of the request.
    """


class CalibrationPair(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    reference: Annotated[str, Field(min_length=1)]
    config: Annotated[str, Field(min_length=1)]


class TrueEffect(Contract):
    """
    The mean pass rates over the main tasks that simulated trials are drawn from. No effect when the two are equal.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    baseline_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The baseline's, such as 0.2.
    """
    config_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    That of the config compared with it, such as 0.8.
    """


class VerdictShares(Contract):
    """
    How often the first comparison, the one with the true effect, got each verdict. No minimum difference is set, so none is Same.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    better: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The share of runs that were better.
    """
    worse: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The share of runs that were worse.
    """
    inconclusive: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The share of runs that were inconclusive.
    """
    no_verdict: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The share of runs that a rule stopped.
    """


class IntervalCoverage(Contract):
    """
    How often the interval of the first comparison held the true difference.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    level: Annotated[float, Field(gt=0.0, lt=1.0)]
    """
    The share of runs that should hold it: the confidence level of the interval, as a mean over the runs, because the Holm step can differ from run to run.
    """
    coverage: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The share of runs that did hold it.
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


class OtherVersion(RootModel[str]):
    root: Annotated[str, Field(min_length=1)]


class CommandItem(RootModel[str]):
    root: Annotated[str, Field(min_length=1)]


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
    default: bool = False
    """
    Use this harness for the sample config.
    """
    other_versions: Annotated[list[OtherVersion], Field(validate_default=True)] = []
    """
    Older releases installed beside the newest.
    """
    image: Annotated[str, Field(pattern="^[a-z0-9][a-z0-9._/-]*$")]
    """
    Its runner image, without a tag.
    """
    command: Annotated[list[CommandItem] | None, Field(min_length=1)] = None
    """
    Executable and arguments for process protocol v1. Omit to load the in-process adapter.
    """


class TrialMemory(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    on: bool
    files: list[StartingFile]


class ProfileSkill(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    name: Annotated[str, Field(min_length=1, pattern="^[^/\\\\]+$")]
    version: Annotated[int, Field(ge=1)]
    files: list[StartingFile]


class TrialSkills(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    mode: Literal["own_and_profile", "profile_only", "off"]
    profile: list[ProfileSkill]


class SharedMemory(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["shared_memory"]
    fix: str


class FileAbsent(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["file_absent"]
    name: Annotated[str, Field(min_length=1)]
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


class FileJsonEquals(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["file_json_equals"]
    name: Annotated[str, Field(min_length=1)]
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    pointer: Annotated[str, Field(pattern="^(?:/(?:[^~/]|~[01])*)*$")]
    expected: Any
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


class OnlyChanged(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["only_changed"]
    name: Annotated[str, Field(min_length=1)]
    paths: list[WorkspacePath]
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


class UnitTests(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["unit_tests"]
    name: Annotated[str, Field(min_length=1)]
    test_files: Annotated[list[StartingFile], Field(min_length=1)]
    command: Annotated[str, Field(min_length=1)]
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False


class TestRun(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    name: Annotated[str, Field(min_length=1)]
    exit_code: int | None
    output: str
    passed: Annotated[int, Field(ge=0)]
    failed: Annotated[int, Field(ge=0)]


class AllMustPass(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["all_must_pass"]


class Weighted(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    rule: Literal["weighted"]
    passMark: Annotated[float, Field(gt=0.0, le=100.0)]
    rubricWeight: Annotated[float, Field(ge=0.0)]


class ScorePart(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    name: Annotated[str, Field(min_length=1)]
    weight: float
    required: bool
    earned: float


class Criterion(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    id: Annotated[str, Field(min_length=1)]
    text: Annotated[str, Field(min_length=1)]
    weight: Annotated[float, Field(gt=0.0)]
    required: bool
    passExample: str
    failExample: str


class SubmittedMark(Contract):
    """
    The Judge supplies only its decision and evidence for one Criterion.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    id: Annotated[str, Field(min_length=1)]
    met: bool
    reason: Annotated[str, Field(min_length=1)]
    quote: Annotated[str, Field(min_length=1)]


class JudgeMark(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    id: Annotated[str, Field(min_length=1)]
    met: bool
    reason: Annotated[str, Field(min_length=1)]
    quote: str
    weight: float
    required: bool


class RubricResult(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    marks: list[JudgeMark]
    score: float
    pass_mark: float
    passed: bool
    required_met: bool


class JudgeTurn(Contract):
    """
    Only the prompts and evidence the judge can see, never another assessment.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    session: Annotated[int, Field(ge=1)]
    prompt: str
    reply: str
    files: list[StartingFile]
    removed_files: list[WorkspacePath]


class JudgeRequest(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    timeout_seconds: Annotated[int, Field(ge=1, le=2100000)] = 3605
    scope: Literal["step", "task"] = "step"
    trajectory: Annotated[list[JudgeTurn], Field(validate_default=True)] = []
    question: Annotated[str, Field(min_length=1)]
    reasoning: str
    answer: str
    criteria: Annotated[list[Criterion], Field(min_length=1)]
    pass_mark: float
    reply: str
    files: list[StartingFile]
    model: Annotated[str, Field(min_length=1)]
    gateway: Annotated[str, Field(min_length=1)]
    token: Annotated[str, Field(min_length=1)]


class JudgeMarksRequest(Contract):
    """
    Verify submitted marks against the scoped evidence and apply the saved Rubric. Supply an empty marks array only when there is no text to quote.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    scope: Literal["step", "task"]
    trajectory: list[JudgeTurn]
    criteria: Annotated[list[Criterion], Field(min_length=1)]
    pass_mark: Annotated[float, Field(gt=0.0, le=100.0)]
    reply: str
    files: list[StartingFile]
    marks: list[SubmittedMark]


class JudgeResult(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    rubric_result: RubricResult | None
    attempts: int


class LabelledMark(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    id: Annotated[str, Field(min_length=1)]
    human: bool
    judge: bool
    note: str


class MarkedReply(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    number: int
    known_bad: bool
    passed: bool
    marks: Annotated[list[LabelledMark], Field(min_length=1)]


class JudgeAgreementRequest(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    replies: Annotated[list[MarkedReply], Field(min_length=1)]


class Disagreement(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    number: int
    id: Annotated[str, Field(min_length=1)]
    human: bool
    judge: bool
    note: str


class JudgeAgreementResult(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    agreement: float
    agreed: int
    total: int
    kappa: float | None
    lower: float | None
    upper: float | None
    method: Annotated[str, Field(min_length=1)]
    bad_failed: int
    bad_total: int
    eligible: bool
    disagreements: list[Disagreement]
    lenient: int
    strict: int


class RunTask(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    task: Annotated[str, Field(min_length=1)]
    agent: Annotated[str, Field(min_length=1)]
    trials: list[ComparedTrial]


class RunFiguresRequest(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    clean_tasks: list[bool] = []
    """
    One flag per task in the run, including those excluded from scoring. True when every trial reached a grade on its first attempt.
    """
    tasks: list[RunTask]
    level: Annotated[float, Field(gt=0.0, lt=1.0)]
    """
    The confidence level, such as 0.95. A verdict needs a corrected p-value below 1 minus this level.
    """
    seed: Annotated[int, Field(ge=0)]
    """
    Where the random numbers start. The same request with the same seed gives the same result.
    """
    awaiting_diagnosis: Literal["count_as_failures", "leave_out"]
    """
    What to do with the trials that are Failed: awaiting diagnosis (ADR-0011). Counting them as failures is the platform's default. Left out, they are treated as not scored.
    """


class RunReliability(Contract):
    """
    Share of tasks completed cleanly, with a Wilson score interval over tasks.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    clean: Annotated[int, Field(ge=0)]
    total: Annotated[int, Field(ge=1)]
    value: Annotated[float, Field(ge=0.0, le=1.0)]
    interval: PassRateInterval


class TaskStepInput(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    position: Annotated[int, Field(ge=1)]
    session: Annotated[int, Field(ge=1)]
    prompt: Annotated[str, Field(min_length=1)]
    await_decision: bool = True
    """
    Pause after saving evidence for a private decision. The last step can exit without waiting.
    """
    reset_workspace: bool = False
    files: Annotated[list[StartingFile], Field(validate_default=True)] = []
    step_budget: Annotated[int | None, Field(ge=1)] = None
    token_budget: Annotated[int | None, Field(ge=1)] = None


class StepDecision(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    position: Annotated[int, Field(ge=1)]
    following: TaskStepInput | None


class StepOutput(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    position: Annotated[int, Field(ge=1)]
    prompt: str | None = None
    """
    The step instruction given to the harness. File contents stay in the workspace.
    """
    status: Literal["completed", "budget_reached", "interrupted"]
    starting_files: list[StartingFile]
    omitted_starting_files: Annotated[list[OutputFile], Field(validate_default=True)] = []
    """
    Pre-step files whose bodies could not be carried as text.
    """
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


class TaskStepStarted(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["task_step_started"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    position: Annotated[int, Field(ge=1)]
    session: Annotated[int, Field(ge=1)]
    introduced_files: Annotated[list[WorkspacePath], Field(validate_default=True)] = []
    """
    Installed paths in input order, including numbered filenames for collisions.
    """
    reset_workspace: bool


class TaskStepEnded(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["task_step_ended"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    position: Annotated[int, Field(ge=1)]
    session: Annotated[int, Field(ge=1)]
    reason: Literal["finished", "limit_reached", "error", "cancelled"]
    """
    A limit_reached or error event says more.
    """


class TaskStepSkipped(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    type: Literal["task_step_skipped"]
    time: Annotated[
        str,
        Field(
            pattern="^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?Z$"
        ),
    ]
    """
    When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
    """
    position: Annotated[int, Field(ge=1)]
    session: Annotated[int, Field(ge=1)]
    reason: Annotated[str, Field(min_length=1)]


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
    chat_turn: Annotated[int, Field(ge=0)] = 0
    instructions: str
    memory: TrialMemory
    skills: TrialSkills
    tools: list[Literal["files", "terminal", "web_search", "code_execution"]] | None
    task_step: TaskStepInput | None = None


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
        | TaskStepStarted
        | TaskStepEnded
        | TaskStepSkipped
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
        | ErrorEvent
        | TaskStepStarted
        | TaskStepEnded
        | TaskStepSkipped,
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
    checks: list[
        Annotated[
            FileExists
            | FileContentEquals
            | FileContentContains
            | FinalAnswerEquals
            | FinalAnswerContains
            | FinalAnswerMatches
            | FileAbsent
            | FileJsonEquals
            | OnlyChanged
            | UnitTests,
            Field(discriminator="type"),
        ]
    ]
    final_answer: str | None
    """
    Null when the trial ended without one.
    """
    files: list[OutputFile]
    """
    The files in the workspace that the checks may look at.
    """
    starting_files: Annotated[list[OutputFile], Field(validate_default=True)] = []
    test_runs: Annotated[list[TestRun], Field(validate_default=True)] = []
    scoring: Annotated[
        AllMustPass | Weighted, Field(discriminator="rule", validate_default=True)
    ] = cast("AllMustPass | Weighted", {"rule": "all_must_pass"})
    rubric_result: RubricResult | None = None


class PlannedComparison(Contract):
    """
    One config compared with its reference: over all the tasks, and over each group that was planned to have a verdict of its own.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    reference: Annotated[str | None, Field(min_length=1)] = None
    """
    The reference config's id. Null or omitted uses the overall baseline.
    """
    config: Annotated[str, Field(min_length=1)]
    """
    The config's id, given back with its figures.
    """
    planned_groups: list[TaskGroup]
    """
    The groups planned to have a verdict of their own. Each counts as one more comparison in the correction.
    """


class ConfigTrials(Contract):
    """
    One config's trials on one task.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    config: Annotated[str, Field(min_length=1)]
    """
    The config's id.
    """
    trials: list[ComparedTrial]
    """
    Its trials.
    """


class FailedTrials(Contract):
    """
    The same change, seen as failed trials of the main tasks compared.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    baseline: FailedCount
    config: FailedCount
    ratio: Annotated[float | None, Field(ge=0.0)]
    """
    The baseline's failed trials for each failed trial of the config: 5 is five times fewer failures. Null when the config had none.
    """


class TaskDifference(Contract):
    """
    How one task changed.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    task: Annotated[str, Field(min_length=1)]
    """
    The task's id, given back with its figures.
    """
    main: bool
    """
    Whether it is one of the main tasks, which alone decide the verdict.
    """
    baseline: TaskPassRate
    config: TaskPassRate
    difference: Annotated[float, Field(ge=-1.0, le=1.0)]
    """
    The config's pass rate minus the baseline's.
    """


class TaskLeftOut(Contract):
    """
    A task that was left out, and how many trials were scored.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    task: Annotated[str, Field(min_length=1)]
    """
    The task's id, given back with its figures.
    """
    main: bool
    """
    Whether it is one of the main tasks, which alone decide the verdict.
    """
    baseline: ScoredCount
    config: ScoredCount


class KnownPassRate(Contract):
    """
    A pass rate that could be worked out.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    state: Literal["known"]
    value: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean of the tasks' pass rates.
    """
    interval: PassRateInterval


class KnownFigure(Contract):
    """
    A figure that could be worked out.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    state: Literal["known"]
    value: Annotated[float, Field(ge=0.0)]
    """
    The figure, in the unit its name says.
    """
    interval: FigureInterval


class GroupVariation(Contract):
    """
    The config whose pass rate varies most across the groups of one grouping. The pass rates are the ones given for that config on those groups.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    grouping: Annotated[str, Field(min_length=1)]
    """
    What the tasks are grouped by.
    """
    config: Annotated[str, Field(min_length=1)]
    """
    The config's id, which can be the baseline's.
    """
    highest: GroupPassRate
    lowest: GroupPassRate
    difference: Annotated[float, Field(gt=0.0, le=1.0)]
    """
    The highest minus the lowest.
    """


class SimulatedSampleSize(Contract):
    """
    The answer: how often simulated runs of the platform's own test find the gap, at the strictest step of the Holm method and with the 10 main tasks a verdict needs.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    main_tasks: Literal["sufficient", "too_few", "no_gap"]
    """
    Whether the plan's main tasks are enough. no_gap when the two pass rates are equal.
    """
    tasks_required: int | Literal["no_gap", "too_many"]
    """
    The main tasks it takes. no_gap when the two pass rates are equal, too_many when it takes more than the planner tries.
    """
    detectable_gap: DetectableGap | None
    """
    What the plan's main tasks could detect when they are too few. Null when they are not, and when no gap at all would get a verdict, as with fewer than 10 main tasks.
    """


class StatisticalCalibrationRequest(Contract):
    """
    The design of an experiment and the true effects to try it on, for the grading service to say how often it gives each verdict when the right answer is known.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    tasks: Annotated[int, Field(ge=1, le=2000)]
    """
    The main tasks of the design.
    """
    trials: Annotated[int, Field(ge=1, le=1000)]
    """
    Trials per main task, for each config.
    """
    pairs: Annotated[list[CalibrationPair], Field(max_length=100, validate_default=True)] = []
    """
    The ordered planned pairs. The first compared config has the true effect wherever it occurs. Without pairs, all comparisons share one baseline and have distinct compared configs.
    """
    comparisons: Annotated[int, Field(ge=1, le=100)]
    """
    The number of planned comparisons in the correction.
    """
    effects: Annotated[list[TrueEffect], Field(max_length=10, min_length=1)]
    """
    The true effects, each simulated by itself.
    """
    variation: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    How much the change varies between tasks, as a standard deviation. Zero when every task has the pass rates of the effect.
    """
    level: Annotated[float, Field(gt=0.0, le=0.99)]
    """
    The confidence level of the experiment, such as 0.95.
    """
    runs: Annotated[int, Field(ge=1, le=10000)]
    """
    How many runs of the experiment to simulate for each effect.
    """
    seed: Annotated[int, Field(ge=0)]
    """
    Where the random numbers start. The same request with the same seed gives the same result.
    """


class CalibratedEffect(Contract):
    """
    What the simulated runs of one true effect gave. Every share is a fraction of the runs.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    effect: TrueEffect
    verdicts: VerdictShares
    any_false_verdict: Annotated[float | None, Field(ge=0.0, le=1.0)]
    """
    The share of runs in which at least one comparison with no true difference was better or worse. Null when every comparison has a true difference.
    """
    interval: IntervalCoverage
    stopped_by: list[
        Annotated[
            TooFewMainTasks
            | TooManyUnscored
            | FlipsIfMissingFailed
            | ExperimentCancelled
            | GroupNotPlanned
            | SharedMemory,
            Field(discriminator="rule"),
        ]
    ]
    """
    Every rule that stopped a verdict of the first comparison. Empty when none did.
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
    memory_files: list[StartingFile] | None = None
    steps: Annotated[list[StepOutput], Field(validate_default=True)] = []


class ComparedTask(Contract):
    """
    One task, with every trial that each config had on it.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    task: Annotated[str, Field(min_length=1)]
    """
    The task's id, given back with its figures.
    """
    main: bool
    """
    Whether it is one of the main tasks, which alone decide the verdict.
    """
    groups: list[TaskGroup]
    """
    The groups it is in, for the figures by group. A task can be in several, or in none.
    """
    baseline: list[ComparedTrial]
    """
    The baseline's trials.
    """
    configs: Annotated[list[ConfigTrials], Field(min_length=1)]
    """
    The trials of each config compared with it.
    """


class MainTasksResult(Contract):
    """
    What the main tasks show. Every task counts the same, however many trials it had.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    tasks: Annotated[int, Field(ge=1)]
    """
    How many main tasks were compared.
    """
    baseline_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean of the tasks' pass rates.
    """
    config_pass_rate: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The mean of the tasks' pass rates.
    """
    difference: Annotated[float, Field(ge=-1.0, le=1.0)]
    """
    The headline: the mean of the tasks' differences.
    """
    points: Annotated[float, Field(ge=-100.0, le=100.0)]
    """
    The headline in points.
    """
    failed_trials: FailedTrials
    interval: Interval
    p_value: Annotated[float, Field(gt=0.0, le=1.0)]
    """
    How often a difference at least this large, either way, comes up when each task's sign is flipped at random. The observed arrangement counts, so it is never zero.
    """
    corrected_p_value: Annotated[float | None, Field(gt=0.0, le=1.0)]
    """
    The p-value after the Holm correction over the planned comparisons. Null for a group or a comparison with no planned verdict.
    """
    arrangements: Annotated[int, Field(ge=1)]
    """
    How many arrangements of signs the test tried.
    """
    every_arrangement: bool
    """
    Whether those were all there are, or a random choice of them.
    """
    largest_hidden_gap: Annotated[float | None, Field(ge=0.0, le=1.0)]
    """
    The largest difference, either way, that the interval still allows. Null unless the verdict is inconclusive.
    """


class SampleSizeResult(Contract):
    """
    The grading service's answer to a sample size request. Differences are fractions: 0.04 is 4 points.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    trials_to_run: Annotated[int, Field(ge=0)]
    """
    Tasks x trials x configs, before retries.
    """
    simulated: SimulatedSampleSize
    approximation: SampleSizeApproximation
    method: SampleSizeMethod


class StatisticalCalibrationResult(Contract):
    """
    The grading service's answer to a statistical calibration request.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    effects: Annotated[list[CalibratedEffect], Field(min_length=1)]
    """
    What each true effect gave, in the order of the request.
    """
    runs: Annotated[int, Field(ge=1)]
    """
    Simulated runs for each effect.
    """
    method: ComparisonMethod


class ComparisonRequest(Contract):
    """
    The trial results of an experiment, for the grading service to compare each planned pair.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    baseline: Annotated[str, Field(min_length=1)]
    """
    The baseline's id, given back where the result names a config.
    """
    comparisons: Annotated[list[PlannedComparison], Field(min_length=1)]
    """
    The comparisons planned before the run, each unordered pair once. The correction counts them all. In an exploratory request, the pair that was not planned.
    """
    tasks: Annotated[list[ComparedTask], Field(min_length=1)]
    """
    Each task once: more trials of a task go in its lists and never make it a second task. Every task has the trials of every config compared.
    """
    level: Annotated[float, Field(gt=0.0, lt=1.0)]
    """
    The confidence level, such as 0.95. A verdict needs a corrected p-value below 1 minus this level.
    """
    minimum_difference: Annotated[float | None, Field(gt=0.0, le=1.0)]
    """
    The smallest difference that matters, as a fraction: 0.05 is 5 points. Null when none was set, and then no verdict is Same.
    """
    maximum_unscored: Annotated[float, Field(ge=0.0, le=1.0)]
    """
    The largest share of a config's trials that may be not scored before there is no verdict. The platform's default is 0.05.
    """
    awaiting_diagnosis: Literal["count_as_failures", "leave_out"]
    """
    What to do with the trials that are Failed: awaiting diagnosis (ADR-0011). Counting them as failures is the platform's default. Left out, they are treated as not scored.
    """
    cancelled: bool
    """
    Whether the experiment was cancelled. Its figures are worked out, but it has no verdict, and only then may a config have no trials on a task.
    """
    exploratory: bool
    """
    Whether these comparisons were not planned before the run. Their figures are worked out, uncorrected and at the level asked for, but none has a verdict.
    """
    seed: Annotated[int, Field(ge=0)]
    """
    Where the random numbers start. The same request with the same seed gives the same result.
    """
    shared_memory: list[str] = []


class GroupOutcome(Contract):
    """
    What one config shows against the baseline on one group of tasks.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    grouping: Annotated[str, Field(min_length=1)]
    """
    What the tasks are grouped by.
    """
    group: Annotated[str, Field(min_length=1)]
    """
    The group's id.
    """
    verdict: Literal["better", "worse", "inconclusive", "same", "no_verdict"]
    """
    Same when a minimum difference was set and the whole interval lies inside it. Otherwise better or worse when the corrected p-value is below 1 minus the level asked for, and inconclusive when it is not. No verdict when a rule stopped it.
    """
    stopped_by: list[
        Annotated[
            TooFewMainTasks
            | TooManyUnscored
            | FlipsIfMissingFailed
            | ExperimentCancelled
            | GroupNotPlanned
            | SharedMemory,
            Field(discriminator="rule"),
        ]
    ]
    """
    Every rule that stopped the verdict. Empty when there is one.
    """
    main_tasks: MainTasksResult | None
    """
    Null when every main task was left out, or there was none.
    """
    other_tasks: OtherTasksResult | None
    """
    Null when every other task was left out, or there was none.
    """


class SecondaryFigures(Contract):
    """
    Cost, time and tokens over one config's scored trials, on main and other tasks alike. Every trial counts the same. A trial that was not scored, or is left out while it awaits diagnosis, is in none of them. The cost per passed task is the cost of all the trials, passed or not, divided by those that passed.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    trials: Annotated[int, Field(ge=0)]
    """
    The scored trials the figures are about.
    """
    cost_per_trial_usd: Annotated[KnownFigure | MissingFigure, Field(discriminator="state")]
    """
    A figure with its interval, or why there is none.
    """
    cost_per_passed_task_usd: Annotated[KnownFigure | MissingFigure, Field(discriminator="state")]
    """
    A figure with its interval, or why there is none.
    """
    median_duration_ms: Annotated[KnownFigure | MissingFigure, Field(discriminator="state")]
    """
    A figure with its interval, or why there is none.
    """
    tokens_per_trial: Annotated[KnownFigure | MissingFigure, Field(discriminator="state")]
    """
    A figure with its interval, or why there is none.
    """


class RunMeasures(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    id: Annotated[str, Field(min_length=1)]
    pass_rate: Annotated[KnownPassRate | MissingPassRate, Field(discriminator="state")]
    """
    One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
    """
    figures: SecondaryFigures


class RunFiguresResult(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    reliability: RunReliability | None = None
    overall: RunMeasures
    by_agent: list[RunMeasures]
    by_task: list[RunMeasures]


class ComparisonOutcome(Contract):
    """
    What one config shows against its reference. Within this outcome, baseline figures refer to that reference.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    reference: Annotated[str, Field(min_length=1)]
    """
    The id of the reference for this comparison.
    """
    config: Annotated[str, Field(min_length=1)]
    """
    The config's id.
    """
    verdict: Literal["better", "worse", "inconclusive", "same", "no_verdict"]
    """
    Same when a minimum difference was set and the whole interval lies inside it. Otherwise better or worse when the corrected p-value is below 1 minus the level asked for, and inconclusive when it is not. No verdict when a rule stopped it.
    """
    stopped_by: list[
        Annotated[
            TooFewMainTasks
            | TooManyUnscored
            | FlipsIfMissingFailed
            | ExperimentCancelled
            | GroupNotPlanned
            | SharedMemory,
            Field(discriminator="rule"),
        ]
    ]
    """
    Every rule that stopped the verdict. Empty when there is one.
    """
    main_tasks: MainTasksResult | None
    """
    Null when every main task was left out, or there was none.
    """
    other_tasks: OtherTasksResult | None
    """
    Null when every other task was left out, or there was none.
    """
    tasks: list[TaskDifference]
    """
    The tasks that were compared, main and other, sorted by their change with the largest drop first. Equal ones are in the order of the request.
    """
    left_out: list[TaskLeftOut]
    """
    The tasks left out of both sides, because one side had half or fewer of its trials scored.
    """
    groups: list[GroupOutcome]
    """
    The same figures for each group of tasks, in the order the request first names them.
    """


class GroupFigures(Contract):
    """
    What one config's trials on one group of tasks passed, cost and took.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    grouping: Annotated[str, Field(min_length=1)]
    """
    What the tasks are grouped by.
    """
    group: Annotated[str, Field(min_length=1)]
    """
    The group's id.
    """
    pass_rate: Annotated[KnownPassRate | MissingPassRate, Field(discriminator="state")]
    """
    One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
    """
    main_pass_rate: Annotated[KnownPassRate | MissingPassRate, Field(discriminator="state")]
    """
    One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
    """
    other_pass_rate: Annotated[KnownPassRate | MissingPassRate, Field(discriminator="state")]
    """
    One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
    """
    figures: SecondaryFigures
    changes: ChangesFromBaseline | None
    """
    The change from the baseline. Null for the baseline itself.
    """


class ConfigFigures(Contract):
    """
    What one config's trials passed, cost and took, over all the tasks and over each group of them.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    config: Annotated[str, Field(min_length=1)]
    """
    The config's id, which can be the baseline's.
    """
    pass_rate: Annotated[KnownPassRate | MissingPassRate, Field(discriminator="state")]
    """
    One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
    """
    main_pass_rate: Annotated[KnownPassRate | MissingPassRate, Field(discriminator="state")]
    """
    One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
    """
    other_pass_rate: Annotated[KnownPassRate | MissingPassRate, Field(discriminator="state")]
    """
    One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
    """
    figures: SecondaryFigures
    changes: ChangesFromBaseline | None
    """
    The change from the baseline. Null for the baseline itself.
    """
    groups: list[GroupFigures]
    """
    The same figures for each group of tasks, in the order the request first names them.
    """


class ComparisonResult(Contract):
    """
    The grading service's answer to a comparison request. Pass rates, differences and limits are fractions: a difference of 0.04 is 4 points.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    comparisons: Annotated[list[ComparisonOutcome], Field(min_length=1)]
    """
    One for each planned comparison, in the order of the request.
    """
    configs: Annotated[list[ConfigFigures], Field(min_length=2)]
    """
    The pass rate and the secondary figures of each config on its own: the baseline, then the others in the order of the request. They never change a verdict.
    """
    variations: list[GroupVariation]
    """
    For each way of grouping, the config that depends most on the group.
    """
    method: ComparisonMethod


class AggregateRequest(Contract):
    """
    TaskStep grades in order, then the optional whole TaskVersion grade.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    assessments: Annotated[list[AssessmentResult], Field(min_length=1)]
    pass_mark: Annotated[float, Field(gt=0.0, le=100.0)]


class AssessmentResult(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    step: Annotated[int | None, Field(ge=1)]
    """
    One-based, or null for the whole TaskVersion.
    """
    weight: Annotated[float, Field(gt=0.0)] = 1
    required: bool = False
    stop_on_failure: bool = False
    status: Literal["completed", "budget_reached", "skipped"] = "completed"
    grade: GradeResult | None


class GradeResult(Contract):
    """
    The grading service's answer to a grade request.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    assessments: Annotated[list[AssessmentResult], Field(validate_default=True)] = []
    stopped_at: Annotated[int | None, Field(ge=1)] = None
    passed: bool
    checks: list[CheckResult]
    """
    One for each check, in the order of the request.
    """
    score: float
    pass_mark: float
    parts: list[ScorePart]
    scoring: Annotated[AllMustPass | Weighted, Field(discriminator="rule")]
    test_runs: list[TestRun]
    rubric_result: RubricResult | None = None


AggregateRequest.model_rebuild()
AssessmentResult.model_rebuild()
