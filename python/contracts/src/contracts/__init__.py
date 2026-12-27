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


class ComparedTrial(Contract):
    """
    What a comparison needs to know of one trial.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    result: Literal["passed", "failed", "not_scored"]
    """
    How its trial result counts. Not scored is left out of the pass rate.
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
    The confidence level, such as 0.95.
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
    trials: Annotated[int, Field(ge=1)]
    """
    All its trials.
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
    arrangements: Annotated[int, Field(ge=0)]
    """
    How many arrangements of signs the test tried. Zero when there was no main task to compare.
    """
    every_arrangement: bool
    """
    Whether those were all there are, or a random choice of them.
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


class ComparedTask(Contract):
    """
    One task, with every trial that each side had on it.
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
    baseline: Annotated[list[ComparedTrial], Field(min_length=1)]
    """
    The baseline's trials.
    """
    config: Annotated[list[ComparedTrial], Field(min_length=1)]
    """
    The trials of the config compared with it.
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


class ComparisonRequest(Contract):
    """
    The trial results of one config and of the baseline on the same tasks, for the grading service to compare.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    tasks: Annotated[list[ComparedTask], Field(min_length=1)]
    """
    Each task once: more trials of a task go in its lists and never make it a second task.
    """
    level: Annotated[float, Field(gt=0.0, lt=1.0)]
    """
    The confidence level of the interval, such as 0.95. A verdict needs a p-value below 1 minus this level.
    """
    seed: Annotated[int, Field(ge=0)]
    """
    Where the random numbers start. The same request with the same seed gives the same result.
    """


class MainTasksResult(Contract):
    """
    What the main tasks show. Every task counts the same, however many trials it had.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    verdict: Literal["better", "worse", "inconclusive"]
    """
    Better or worse when the p-value is below 1 minus the level, otherwise inconclusive.
    """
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


class ComparisonResult(Contract):
    """
    The grading service's answer to a comparison request. Pass rates, differences and limits are fractions: a difference of 0.04 is 4 points.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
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
    The tasks that were compared, main and other, in the order of the request.
    """
    left_out: list[TaskLeftOut]
    """
    The tasks left out of both sides, because one side had half or fewer of its trials scored.
    """
    method: ComparisonMethod
