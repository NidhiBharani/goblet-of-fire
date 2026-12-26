// Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.
/**
 * What crosses between the TypeScript and Python sides (ADR-0001). Every field is required; one with nothing to say is null.
 */
export type Contract =
  | TrialSpec
  | TraceEvent
  | ExitCode
  | GradeRequest
  | GradeResult
  | ComparisonRequest
  | ComparisonResult
  | SampleSizeRequest
  | SampleSizeResult
  | TrialOutput
  | GatewayError
  | HarnessManifest;
/**
 * A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
 */
export type WorkspacePath = string;
/**
 * One entry in a trace. A container prints them as JSON lines on standard output (ADR-0004).
 */
export type TraceEvent =
  | SessionStarted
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
  | ErrorEvent;
/**
 * When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
 */
export type Time = string;
/**
 * How a trial container ended. Any other code is a fault of the container. Cancelled answers a stop signal: whoever sent it knows why, and if the platform did not, that is a fault of the container too.
 */
export type ExitCode = 0 | 10 | 20 | 143;
/**
 * A deterministic grader on a task. A new type joins by adding its definition to this list.
 */
export type Check =
  FileExists | FileContentEquals | FileContentContains | FinalAnswerEquals | FinalAnswerContains | FinalAnswerMatches;

/**
 * Everything a trial container is given. It never says which config it runs, and holds no checks, expected values or answer.
 */
export interface TrialSpec {
  /**
   * The prompt the agent is given.
   */
  question: string;
  /**
   * The task version's files, written into the workspace before the session starts.
   */
  starting_files: StartingFile[];
  settings: Settings;
  /**
   * The most model calls the trial may make.
   */
  step_budget: number;
  /**
   * The most tokens the trial may use, over all its model calls.
   */
  token_budget: number;
  time_limit_seconds: number;
  /**
   * The base address of the model gateway's OpenAI-compatible chat API.
   */
  gateway_address: string;
  /**
   * The key for the model gateway. It works for this trial only.
   */
  trial_token: string;
}
export interface StartingFile {
  path: WorkspacePath;
  /**
   * The file's text, written as UTF-8.
   */
  content: string;
}
/**
 * What the model gateway applies to every model call of a trial. Null leaves the model's own default.
 */
export interface Settings {
  /**
   * The model name asked for on the proxy link.
   */
  model: string;
  temperature: number | null;
  /**
   * One of the model's own levels, such as low or high.
   */
  thinking_effort: string | null;
  max_output_tokens: number | null;
}
/**
 * The first event of every session.
 */
export interface SessionStarted {
  type: "session_started";
  time: Time;
  /**
   * 1 for the trial's first session.
   */
  session: number;
  /**
   * The version the harness itself reports.
   */
  harness_version: string;
  settings: Settings;
}
/**
 * The last event of every session.
 */
export interface SessionEnded {
  type: "session_ended";
  time: Time;
  /**
   * 1 for the trial's first session.
   */
  session: number;
  /**
   * A limit_reached or error event says more.
   */
  reason: "finished" | "limit_reached" | "error" | "cancelled";
}
/**
 * Something said in the conversation.
 */
export interface MessageEvent {
  type: "message";
  time: Time;
  /**
   * Who sent it: the harness's own instructions, the question, or the agent.
   */
  sender: "system" | "user" | "assistant";
  /**
   * The full text.
   */
  text: string;
  /**
   * The model's visible reasoning, or null when the provider returned none.
   */
  reasoning: string | null;
}
/**
 * Written by the model gateway, never by an adapter. A token count or cost that is not known is null, never zero.
 */
export interface ModelCall {
  type: "model_call";
  time: Time;
  settings_sent: Settings;
  /**
   * The model the proxy link says answered.
   */
  real_model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  /**
   * The whole call, with its retries and its rate-limit wait.
   */
  duration_ms: number;
  /**
   * The part of the duration spent waiting on a rate limit.
   */
  rate_limit_wait_ms: number;
  /**
   * Tries after the first.
   */
  retries: number;
  /**
   * How the call ended. A call refused over a budget never reached the model. An invalid request is one the harness wrote wrongly. A cancelled call was cut off by the harness, or by the end of the trial, before the reply was complete.
   */
  ending:
    | "answered"
    | "refused_over_budget"
    | "provider_fault"
    | "refused_by_model"
    | "context_limit_passed"
    | "invalid_request"
    | "cancelled";
}
/**
 * The agent used a tool.
 */
export interface ToolCall {
  type: "tool_call";
  time: Time;
  /**
   * Joins the call to its result. The adapter makes one up when the harness has none.
   */
  call_id: string;
  /**
   * The harness's own name for the tool.
   */
  tool: string;
  /**
   * What the tool is for, because names differ between harnesses.
   */
  purpose_group: "files" | "terminal" | "web_search" | "code_execution" | "other";
  /**
   * As the model gave them: usually an object, but any JSON value, such as text that could not be read as arguments.
   */
  arguments: unknown;
}
/**
 * What a tool call gave back.
 */
export interface ToolResult {
  type: "tool_result";
  time: Time;
  /**
   * The call_id of its tool call.
   */
  call_id: string;
  /**
   * The harness's own name for the tool.
   */
  tool: string;
  /**
   * What the agent was shown.
   */
  output: string;
  failed: boolean;
  /**
   * Null when the harness does not report it.
   */
  duration_ms: number | null;
}
/**
 * Memory the harness gave the agent as a session started.
 */
export interface MemoryLoaded {
  type: "memory_loaded";
  time: Time;
  /**
   * Where the harness keeps it, such as a file name.
   */
  source: string;
  /**
   * The exact text loaded.
   */
  text: string;
}
/**
 * One change to the harness's memory.
 */
export interface MemoryWritten {
  type: "memory_written";
  time: Time;
  /**
   * Where the harness keeps it, such as a file name.
   */
  source: string;
  /**
   * Null when it is new.
   */
  before: string | null;
  /**
   * Null when it was removed.
   */
  after: string | null;
}
/**
 * The skills the agent could see.
 */
export interface SkillOffered {
  type: "skill_offered";
  time: Time;
  skills: Skill[];
}
export interface Skill {
  name: string;
  /**
   * Null when the skill states none.
   */
  version: string | null;
}
/**
 * The agent opened a skill.
 */
export interface SkillUsed {
  type: "skill_used";
  time: Time;
  skill: Skill;
}
/**
 * The trial ran out of steps, tokens or time.
 */
export interface LimitReached {
  type: "limit_reached";
  time: Time;
  /**
   * Which limit.
   */
  limit: "steps" | "tokens" | "time";
  /**
   * The limit itself: a number of steps, tokens or seconds.
   */
  value: number;
  /**
   * The step it happened on, counted in model calls.
   */
  step: number;
}
/**
 * Something failed. A tool that fails is a tool_result, not an error.
 */
export interface ErrorEvent {
  type: "error";
  time: Time;
  /**
   * Whose fault it was.
   */
  fault: "harness" | "provider" | "container";
  /**
   * The part that failed, such as a model call or the workspace.
   */
  where: string;
  /**
   * What failed, in plain words.
   */
  message: string;
}
/**
 * A task version's checks, and what a trial left behind for them to look at.
 */
export interface GradeRequest {
  /**
   * @minItems 1
   */
  checks: Check[];
  /**
   * Null when the trial ended without one.
   */
  final_answer: string | null;
  /**
   * The files in the workspace that the checks may look at.
   */
  files: OutputFile[];
}
/**
 * Passes when the file is there.
 */
export interface FileExists {
  type: "file_exists";
  /**
   * What an author calls the check.
   */
  name: string;
  path: WorkspacePath;
}
/**
 * Passes when the file holds exactly the expected text.
 */
export interface FileContentEquals {
  type: "file_content_equals";
  /**
   * What an author calls the check.
   */
  name: string;
  path: WorkspacePath;
  expected: string;
}
/**
 * Passes when the expected text is somewhere in the file.
 */
export interface FileContentContains {
  type: "file_content_contains";
  /**
   * What an author calls the check.
   */
  name: string;
  path: WorkspacePath;
  expected: string;
}
/**
 * Passes when the final answer is exactly the expected text.
 */
export interface FinalAnswerEquals {
  type: "final_answer_equals";
  /**
   * What an author calls the check.
   */
  name: string;
  expected: string;
}
/**
 * Passes when the expected text is somewhere in the final answer.
 */
export interface FinalAnswerContains {
  type: "final_answer_contains";
  /**
   * What an author calls the check.
   */
  name: string;
  expected: string;
}
/**
 * Passes when the pattern is found in the final answer.
 */
export interface FinalAnswerMatches {
  type: "final_answer_matches";
  /**
   * What an author calls the check.
   */
  name: string;
  /**
   * A regular expression.
   */
  pattern: string;
}
export interface OutputFile {
  path: WorkspacePath;
  /**
   * The file's text, or null when it is not UTF-8 text or is too large to carry.
   */
  content: string | null;
}
/**
 * The grading service's answer to a grade request.
 */
export interface GradeResult {
  /**
   * Whether the task's scoring rule was met: every check passed.
   */
  passed: boolean;
  /**
   * One for each check, in the order of the request.
   *
   * @minItems 1
   */
  checks: CheckResult[];
}
/**
 * What one check found. It is shown to an Engineer, the expected value included, and never enters a container.
 */
export interface CheckResult {
  /**
   * What an author calls the check.
   */
  name: string;
  /**
   * The file or answer it looked at.
   */
  looked_at: string;
  /**
   * What it expected.
   */
  expected: string;
  /**
   * What it found, or null when there was nothing to look at.
   */
  found: string | null;
  /**
   * A check that could not run, such as one with a bad pattern, is an error in the check and not a failure of the agent.
   */
  outcome: "passed" | "failed" | "could_not_run";
  /**
   * Why, in plain words.
   */
  message: string;
}
/**
 * The trial results of one config and of the baseline on the same tasks, for the grading service to compare.
 */
export interface ComparisonRequest {
  /**
   * Each task once: more trials of a task go in its lists and never make it a second task.
   *
   * @minItems 1
   */
  tasks: ComparedTask[];
  /**
   * The confidence level of the interval, such as 0.95. A verdict needs a p-value below 1 minus this level.
   */
  level: number;
  /**
   * Where the random numbers start. The same request with the same seed gives the same result.
   */
  seed: number;
}
/**
 * One task, with every trial that each side had on it.
 */
export interface ComparedTask {
  /**
   * The task's id, given back with its figures.
   */
  task: string;
  /**
   * Whether it is one of the main tasks, which alone decide the verdict.
   */
  main: boolean;
  /**
   * The baseline's trials.
   *
   * @minItems 1
   */
  baseline: ComparedTrial[];
  /**
   * The trials of the config compared with it.
   *
   * @minItems 1
   */
  config: ComparedTrial[];
}
/**
 * What a comparison needs to know of one trial.
 */
export interface ComparedTrial {
  /**
   * How its trial result counts. Not scored is left out of the pass rate.
   */
  result: "passed" | "failed" | "not_scored";
}
/**
 * The grading service's answer to a comparison request. Pass rates, differences and limits are fractions: a difference of 0.04 is 4 points.
 */
export interface ComparisonResult {
  /**
   * Null when every main task was left out, or there was none.
   */
  main_tasks: MainTasksResult | null;
  /**
   * Null when every other task was left out, or there was none.
   */
  other_tasks: OtherTasksResult | null;
  /**
   * The tasks that were compared, main and other, in the order of the request.
   */
  tasks: TaskDifference[];
  /**
   * The tasks left out of both sides, because one side had half or fewer of its trials scored.
   */
  left_out: TaskLeftOut[];
  method: ComparisonMethod;
}
/**
 * What the main tasks show. Every task counts the same, however many trials it had.
 */
export interface MainTasksResult {
  /**
   * Better or worse when the p-value is below 1 minus the level, otherwise inconclusive.
   */
  verdict: "better" | "worse" | "inconclusive";
  /**
   * How many main tasks were compared.
   */
  tasks: number;
  /**
   * The mean of the tasks' pass rates.
   */
  baseline_pass_rate: number;
  /**
   * The mean of the tasks' pass rates.
   */
  config_pass_rate: number;
  /**
   * The headline: the mean of the tasks' differences.
   */
  difference: number;
  /**
   * The headline in points.
   */
  points: number;
  failed_trials: FailedTrials;
  interval: Interval;
  /**
   * How often a difference at least this large, either way, comes up when each task's sign is flipped at random. The observed arrangement counts, so it is never zero.
   */
  p_value: number;
  /**
   * The largest difference, either way, that the interval still allows. Null unless the verdict is inconclusive.
   */
  largest_hidden_gap: number | null;
}
/**
 * The same change, seen as failed trials of the main tasks compared.
 */
export interface FailedTrials {
  baseline: FailedCount;
  config: FailedCount;
  /**
   * The baseline's failed trials for each failed trial of the config: 5 is five times fewer failures. Null when the config had none.
   */
  ratio: number | null;
}
/**
 * How many of the scored trials failed.
 */
export interface FailedCount {
  /**
   * Failed trials.
   */
  failed: number;
  /**
   * Scored trials.
   */
  scored: number;
}
/**
 * The interval around the headline.
 */
export interface Interval {
  /**
   * The confidence level, such as 0.95.
   */
  level: number;
  /**
   * The lower limit.
   */
  low: number;
  /**
   * The upper limit.
   */
  high: number;
}
/**
 * The other tasks as one line. They only check that nothing else got worse, so they have no verdict.
 */
export interface OtherTasksResult {
  /**
   * How many other tasks were compared.
   */
  tasks: number;
  /**
   * The mean of the tasks' pass rates.
   */
  baseline_pass_rate: number;
  /**
   * The mean of the tasks' pass rates.
   */
  config_pass_rate: number;
  /**
   * The mean of the tasks' differences.
   */
  difference: number;
}
/**
 * How one task changed.
 */
export interface TaskDifference {
  /**
   * The task's id, given back with its figures.
   */
  task: string;
  /**
   * Whether it is one of the main tasks, which alone decide the verdict.
   */
  main: boolean;
  baseline: TaskPassRate;
  config: TaskPassRate;
  /**
   * The config's pass rate minus the baseline's.
   */
  difference: number;
}
/**
 * One side's pass rate on one task.
 */
export interface TaskPassRate {
  /**
   * Passed trials.
   */
  passed: number;
  /**
   * Scored trials.
   */
  scored: number;
  /**
   * Passed trials divided by scored trials.
   */
  pass_rate: number;
}
/**
 * A task that was left out, and how many trials were scored.
 */
export interface TaskLeftOut {
  /**
   * The task's id, given back with its figures.
   */
  task: string;
  /**
   * Whether it is one of the main tasks, which alone decide the verdict.
   */
  main: boolean;
  baseline: ScoredCount;
  config: ScoredCount;
}
/**
 * How many of one side's trials on one task were scored.
 */
export interface ScoredCount {
  /**
   * Scored trials.
   */
  scored: number;
  /**
   * All its trials.
   */
  trials: number;
}
/**
 * How the figures were worked out, so that they can be named and repeated.
 */
export interface ComparisonMethod {
  /**
   * The test behind the p-value: two-sided, on the mean of the main tasks' differences.
   */
  test: "paired_permutation";
  /**
   * How many arrangements of signs the test tried. Zero when there was no main task to compare.
   */
  arrangements: number;
  /**
   * Whether those were all there are, or a random choice of them.
   */
  every_arrangement: boolean;
  /**
   * How many resamples of tasks, then of trials within each task, the interval comes from.
   */
  resamples: number;
  /**
   * The seed of the request.
   */
  seed: number;
}
/**
 * The size of a plan and the two pass rates it should tell apart, for the grading service to say how many main tasks that takes.
 */
export interface SampleSizeRequest {
  /**
   * The main tasks the plan has. Zero while none is chosen. The most is also the most the planner tries.
   */
  tasks: number;
  /**
   * Trials per main task, for each config.
   */
  trials: number;
  /**
   * The configs that run, the baseline included.
   */
  configs: number;
  /**
   * The planned comparisons. Each one more raises the bar for a verdict.
   */
  comparisons: number;
  /**
   * The mean pass rate of the baseline over the main tasks, such as 0.95.
   */
  baseline_pass_rate: number;
  /**
   * The mean pass rate expected of the config compared with it, such as 0.99.
   */
  expected_pass_rate: number;
  /**
   * How much the change varies between tasks, as a standard deviation. Zero when every task changes by the same amount.
   */
  variation: number;
  /**
   * The confidence level of the experiment, such as 0.95.
   */
  level: number;
  /**
   * Where the random numbers start. The same request with the same seed gives the same result.
   */
  seed: number;
}
/**
 * The grading service's answer to a sample size request. Differences are fractions: 0.04 is 4 points.
 */
export interface SampleSizeResult {
  /**
   * Tasks x trials x configs, before retries.
   */
  trials_to_run: number;
  simulated: SimulatedSampleSize;
  approximation: SampleSizeApproximation;
  method: SampleSizeMethod;
}
/**
 * The answer: how often simulated runs of the platform's own test find the gap, at the strictest step of the Holm method and with the 10 main tasks a verdict needs.
 */
export interface SimulatedSampleSize {
  /**
   * Whether the plan's main tasks are enough. no_gap when the two pass rates are equal.
   */
  main_tasks: "sufficient" | "too_few" | "no_gap";
  /**
   * The main tasks it takes. no_gap when the two pass rates are equal, too_many when it takes more than the planner tries.
   */
  tasks_required: number | ("no_gap" | "too_many");
  /**
   * What the plan's main tasks could detect when they are too few. Null when they are not, and when no gap at all would get a verdict, as with fewer than 10 main tasks.
   */
  detectable_gap: DetectableGap | null;
}
/**
 * The smallest change from the baseline pass rate that a plan would find, to a whole point. It goes the way of the expected pass rate, or the other way when the pass rate has no room left on that side.
 */
export interface DetectableGap {
  /**
   * The pass rate the other config would need.
   */
  pass_rate: number;
  /**
   * That pass rate minus the baseline's.
   */
  difference: number;
}
/**
 * The figures of the Run size sheet (docs/prd/run-size.md), from formulas and not from simulated runs. They stand beside the answer and never replace it.
 */
export interface SampleSizeApproximation {
  /**
   * How far the interval would reach either side of the measured difference, at the strictest step of the Holm method. Null with no main task.
   */
  interval_half_width: number | null;
  /**
   * Whether the plan's main tasks would show the gap at least 80% of the time.
   */
  detectable: boolean;
  /**
   * The main tasks it takes, or no_gap when the two pass rates are equal.
   */
  tasks_required: number | "no_gap";
  /**
   * The same with twice the trials per task.
   */
  tasks_required_with_twice_the_trials: number | "no_gap";
  /**
   * The same with the change spread more evenly: half the variation.
   */
  tasks_required_with_half_the_variation: number | "no_gap";
  /**
   * The difference that could still be hidden when no task differs: 3 / tasks. Null with no main task.
   */
  largest_hidden_difference: number | null;
}
/**
 * How the simulated answer was worked out, so that it can be named and repeated.
 */
export interface SampleSizeMethod {
  /**
   * The test that each simulated run applies: two-sided, on the mean of the main tasks' differences.
   */
  test: "paired_permutation";
  /**
   * The share of runs that must find the gap, in its own direction.
   */
  power: number;
  /**
   * Simulated runs for each number of tasks tried.
   */
  runs: number;
  /**
   * The most main tasks tried.
   */
  most_tasks: number;
  /**
   * The seed of the request.
   */
  seed: number;
}
/**
 * What a trial left behind. The runner writes it to a file in the harness home when the session has ended.
 */
export interface TrialOutput {
  /**
   * The agent's last message, or null when it gave none.
   */
  final_answer: string | null;
  /**
   * Files in the workspace that are new or differ from the starting files.
   */
  changed_files: OutputFile[];
  /**
   * Starting files that are gone.
   */
  removed_files: WorkspacePath[];
}
/**
 * Why the model gateway did not answer a model call: what stands under error in the body, as in the OpenAI API. A harness passes it on, and its adapter reads the code. Some harnesses also read the message, so one about a budget must not sound like a passed context limit, as "token limit" does.
 */
export interface GatewayError {
  message: string;
  type: string;
  param: string | null;
  code: "step_budget_reached" | "token_budget_reached" | "provider_fault" | "model_refused" | "context_length_exceeded";
}
/**
 * What each harness folder says about itself, in manifest.json. The image build and the seed read it, so a name and a version are typed once.
 */
export interface HarnessManifest {
  /**
   * The name of its folder too.
   */
  name: string;
  /**
   * The exact version its image installs.
   */
  version: string;
  /**
   * Its runner image, without a tag.
   */
  image: string;
}

export declare const ExitCode: { readonly finished: 0; readonly budget_reached: 10; readonly harness_error: 20; readonly cancelled: 143 };
export declare class ContractError extends Error {}
export declare function isWorkspacePath(value: unknown): value is WorkspacePath;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseWorkspacePath(value: unknown): WorkspacePath;
export declare function isTrialSpec(value: unknown): value is TrialSpec;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialSpec(value: unknown): TrialSpec;
export declare function isStartingFile(value: unknown): value is StartingFile;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseStartingFile(value: unknown): StartingFile;
export declare function isSettings(value: unknown): value is Settings;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSettings(value: unknown): Settings;
export declare function isTraceEvent(value: unknown): value is TraceEvent;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTraceEvent(value: unknown): TraceEvent;
export declare function isTime(value: unknown): value is Time;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTime(value: unknown): Time;
export declare function isSkill(value: unknown): value is Skill;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSkill(value: unknown): Skill;
export declare function isSessionStarted(value: unknown): value is SessionStarted;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSessionStarted(value: unknown): SessionStarted;
export declare function isSessionEnded(value: unknown): value is SessionEnded;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSessionEnded(value: unknown): SessionEnded;
export declare function isMessageEvent(value: unknown): value is MessageEvent;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMessageEvent(value: unknown): MessageEvent;
export declare function isModelCall(value: unknown): value is ModelCall;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseModelCall(value: unknown): ModelCall;
export declare function isToolCall(value: unknown): value is ToolCall;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseToolCall(value: unknown): ToolCall;
export declare function isToolResult(value: unknown): value is ToolResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseToolResult(value: unknown): ToolResult;
export declare function isMemoryLoaded(value: unknown): value is MemoryLoaded;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMemoryLoaded(value: unknown): MemoryLoaded;
export declare function isMemoryWritten(value: unknown): value is MemoryWritten;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMemoryWritten(value: unknown): MemoryWritten;
export declare function isSkillOffered(value: unknown): value is SkillOffered;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSkillOffered(value: unknown): SkillOffered;
export declare function isSkillUsed(value: unknown): value is SkillUsed;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSkillUsed(value: unknown): SkillUsed;
export declare function isLimitReached(value: unknown): value is LimitReached;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseLimitReached(value: unknown): LimitReached;
export declare function isErrorEvent(value: unknown): value is ErrorEvent;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseErrorEvent(value: unknown): ErrorEvent;
export declare function isExitCode(value: unknown): value is ExitCode;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseExitCode(value: unknown): ExitCode;
export declare function isCheck(value: unknown): value is Check;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseCheck(value: unknown): Check;
export declare function isFileExists(value: unknown): value is FileExists;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFileExists(value: unknown): FileExists;
export declare function isFileContentEquals(value: unknown): value is FileContentEquals;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFileContentEquals(value: unknown): FileContentEquals;
export declare function isFileContentContains(value: unknown): value is FileContentContains;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFileContentContains(value: unknown): FileContentContains;
export declare function isFinalAnswerEquals(value: unknown): value is FinalAnswerEquals;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFinalAnswerEquals(value: unknown): FinalAnswerEquals;
export declare function isFinalAnswerContains(value: unknown): value is FinalAnswerContains;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFinalAnswerContains(value: unknown): FinalAnswerContains;
export declare function isFinalAnswerMatches(value: unknown): value is FinalAnswerMatches;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFinalAnswerMatches(value: unknown): FinalAnswerMatches;
export declare function isGradeRequest(value: unknown): value is GradeRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGradeRequest(value: unknown): GradeRequest;
export declare function isOutputFile(value: unknown): value is OutputFile;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseOutputFile(value: unknown): OutputFile;
export declare function isGradeResult(value: unknown): value is GradeResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGradeResult(value: unknown): GradeResult;
export declare function isCheckResult(value: unknown): value is CheckResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseCheckResult(value: unknown): CheckResult;
export declare function isComparisonRequest(value: unknown): value is ComparisonRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparisonRequest(value: unknown): ComparisonRequest;
export declare function isComparedTask(value: unknown): value is ComparedTask;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparedTask(value: unknown): ComparedTask;
export declare function isComparedTrial(value: unknown): value is ComparedTrial;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparedTrial(value: unknown): ComparedTrial;
export declare function isComparisonResult(value: unknown): value is ComparisonResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparisonResult(value: unknown): ComparisonResult;
export declare function isMainTasksResult(value: unknown): value is MainTasksResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMainTasksResult(value: unknown): MainTasksResult;
export declare function isFailedTrials(value: unknown): value is FailedTrials;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFailedTrials(value: unknown): FailedTrials;
export declare function isFailedCount(value: unknown): value is FailedCount;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFailedCount(value: unknown): FailedCount;
export declare function isInterval(value: unknown): value is Interval;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseInterval(value: unknown): Interval;
export declare function isOtherTasksResult(value: unknown): value is OtherTasksResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseOtherTasksResult(value: unknown): OtherTasksResult;
export declare function isTaskDifference(value: unknown): value is TaskDifference;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskDifference(value: unknown): TaskDifference;
export declare function isTaskPassRate(value: unknown): value is TaskPassRate;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskPassRate(value: unknown): TaskPassRate;
export declare function isTaskLeftOut(value: unknown): value is TaskLeftOut;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskLeftOut(value: unknown): TaskLeftOut;
export declare function isScoredCount(value: unknown): value is ScoredCount;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseScoredCount(value: unknown): ScoredCount;
export declare function isComparisonMethod(value: unknown): value is ComparisonMethod;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparisonMethod(value: unknown): ComparisonMethod;
export declare function isSampleSizeRequest(value: unknown): value is SampleSizeRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSampleSizeRequest(value: unknown): SampleSizeRequest;
export declare function isSampleSizeResult(value: unknown): value is SampleSizeResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSampleSizeResult(value: unknown): SampleSizeResult;
export declare function isSimulatedSampleSize(value: unknown): value is SimulatedSampleSize;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSimulatedSampleSize(value: unknown): SimulatedSampleSize;
export declare function isDetectableGap(value: unknown): value is DetectableGap;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseDetectableGap(value: unknown): DetectableGap;
export declare function isSampleSizeApproximation(value: unknown): value is SampleSizeApproximation;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSampleSizeApproximation(value: unknown): SampleSizeApproximation;
export declare function isSampleSizeMethod(value: unknown): value is SampleSizeMethod;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSampleSizeMethod(value: unknown): SampleSizeMethod;
export declare function isTrialOutput(value: unknown): value is TrialOutput;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialOutput(value: unknown): TrialOutput;
export declare function isGatewayError(value: unknown): value is GatewayError;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGatewayError(value: unknown): GatewayError;
export declare function isHarnessManifest(value: unknown): value is HarnessManifest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseHarnessManifest(value: unknown): HarnessManifest;
