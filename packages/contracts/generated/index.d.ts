// Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.
/**
 * What crosses between the TypeScript and Python sides (ADR-0001). Every field is required; one with nothing to say is null.
 */
export type Contract =
  | RunFiguresRequest
  | RunFiguresResult
  | TrialSpec
  | StepDecision
  | TraceEvent
  | ExitCode
  | AggregateRequest
  | GradeRequest
  | GradeResult
  | ComparisonRequest
  | ComparisonResult
  | SampleSizeRequest
  | SampleSizeResult
  | StatisticalCalibrationRequest
  | StatisticalCalibrationResult
  | TrialOutput
  | GatewayError
  | HarnessManifest
  | JudgeRequest
  | JudgeResult
  | JudgeMarksRequest
  | RubricResult
  | JudgeAgreementRequest
  | JudgeAgreementResult;
/**
 * One config's pass rate over several tasks with its interval, or why there is none. It is the mean of the pass rates of the tasks, main and other, that have more than half of that config's trials scored, and every task counts the same. It never changes a verdict.
 */
export type MeanPassRate = KnownPassRate | MissingPassRate;
/**
 * A figure with its interval, or why there is none.
 */
export type SecondaryFigure = KnownFigure | MissingFigure;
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
  | ErrorEvent
  | TaskStepStarted
  | TaskStepEnded
  | TaskStepSkipped;
/**
 * When the event happened, or when a call began: UTC, as 2026-12-26T10:00:00.000Z.
 */
export type Time = string;
/**
 * How a trial container ended. Any other code is a fault of the container. Cancelled answers a stop signal: whoever sent it knows why, and if the platform did not, that is a fault of the container too.
 */
export type ExitCode = 0 | 10 | 20 | 143;
export type Scoring = AllMustPass | Weighted;
/**
 * A deterministic grader on a task. A new type joins by adding its definition to this list.
 */
export type Check =
  | FileExists
  | FileContentEquals
  | FileContentContains
  | FinalAnswerEquals
  | FinalAnswerContains
  | FinalAnswerMatches
  | FileAbsent
  | FileJsonEquals
  | OnlyChanged
  | UnitTests;
export type Scoring1 = AllMustPass | Weighted;
/**
 * A rule that stopped a verdict, and what would fix it.
 */
export type StoppingRule =
  TooFewMainTasks | TooManyUnscored | FlipsIfMissingFailed | ExperimentCancelled | GroupNotPlanned | SharedMemory;

export interface RunFiguresRequest {
  /**
   * One flag per task in the run, including those excluded from scoring. True when every trial reached a grade on its first attempt.
   */
  clean_tasks?: boolean[];
  tasks: RunTask[];
  /**
   * The confidence level, such as 0.95. A verdict needs a corrected p-value below 1 minus this level.
   */
  level: number;
  /**
   * Where the random numbers start. The same request with the same seed gives the same result.
   */
  seed: number;
  /**
   * What to do with the trials that are Failed: awaiting diagnosis (ADR-0011). Counting them as failures is the platform's default. Left out, they are treated as not scored.
   */
  awaiting_diagnosis: "count_as_failures" | "leave_out";
}
export interface RunTask {
  task: string;
  agent: string;
  trials: ComparedTrial[];
}
/**
 * What a comparison needs to know of one trial. Only its result can change a verdict.
 */
export interface ComparedTrial {
  /**
   * How its trial result counts. Failed: awaiting diagnosis is told apart from the other failures, because it can be left out. Not scored is left out of the pass rate.
   */
  result: "passed" | "failed" | "awaiting_diagnosis" | "not_scored";
  /**
   * What the agent's model calls cost, without the judge's. Null when it is not known, never zero.
   */
  cost_usd: number | null;
  /**
   * Its model and tool time, already without waiting in the queue or on a rate limit.
   */
  duration_ms: number;
  /**
   * The input and output tokens of the agent's model calls. Null when they are not known, never zero.
   */
  tokens: number | null;
}
export interface RunFiguresResult {
  reliability?: RunReliability | null;
  overall: RunMeasures;
  by_agent: RunMeasures[];
  by_task: RunMeasures[];
}
/**
 * Share of tasks completed cleanly, with a Wilson score interval over tasks.
 */
export interface RunReliability {
  clean: number;
  total: number;
  value: number;
  interval: PassRateInterval;
}
/**
 * A bounded rate interval. Reliability uses Wilson limits. A config's pass rate uses resamples of tasks, then of trials within each task. When every task passed every trial, or none did, the resamples would show no doubt, so the other limit is about 3 divided by the number of tasks away. It always holds the pass rate.
 */
export interface PassRateInterval {
  /**
   * The confidence level asked for. No correction applies, because this pass rate decides nothing.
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
export interface RunMeasures {
  id: string;
  pass_rate: MeanPassRate;
  figures: SecondaryFigures;
}
/**
 * A pass rate that could be worked out.
 */
export interface KnownPassRate {
  state: "known";
  /**
   * The mean of the tasks' pass rates.
   */
  value: number;
  interval: PassRateInterval;
}
/**
 * A pass rate that cannot be given. It is not zero.
 */
export interface MissingPassRate {
  state: "missing";
  /**
   * No task has more than half of the config's trials scored.
   */
  reason: "no_task_mostly_scored";
}
/**
 * Cost, time and tokens over one config's scored trials, on main and other tasks alike. Every trial counts the same. A trial that was not scored, or is left out while it awaits diagnosis, is in none of them. The cost per passed task is the cost of all the trials, passed or not, divided by those that passed.
 */
export interface SecondaryFigures {
  /**
   * The scored trials the figures are about.
   */
  trials: number;
  cost_per_trial_usd: SecondaryFigure;
  cost_per_passed_task_usd: SecondaryFigure;
  median_duration_ms: SecondaryFigure;
  tokens_per_trial: SecondaryFigure;
}
/**
 * A figure that could be worked out.
 */
export interface KnownFigure {
  state: "known";
  /**
   * The figure, in the unit its name says.
   */
  value: number;
  interval: FigureInterval;
}
/**
 * The interval around a secondary figure, in the figure's own unit, from resamples of tasks, then of trials within each task. It always holds the figure.
 */
export interface FigureInterval {
  /**
   * The confidence level asked for. No correction applies, because these figures decide nothing.
   */
  level: number;
  /**
   * The lower limit.
   */
  low: number;
  /**
   * The upper limit. Null when there is none: so few trials passed that too many resamples hold no passed trial. Only the cost per passed task can have none.
   */
  high: number | null;
}
/**
 * A figure that cannot be given. It is not zero.
 */
export interface MissingFigure {
  state: "missing";
  /**
   * Unknown when a trial's cost or tokens are not known. When there was no scored trial, or none that passed, that is the reason, whatever is known of their cost.
   */
  reason: "unknown" | "no_scored_trial" | "no_passed_trial";
}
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
  chat_turn?: number;
  instructions: string;
  memory: TrialMemory;
  skills: TrialSkills;
  tools: ("files" | "terminal" | "web_search" | "code_execution")[] | null;
  task_step?: TaskStepInput | null;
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
export interface TrialMemory {
  on: boolean;
  files: StartingFile[];
}
export interface TrialSkills {
  mode: "own_and_profile" | "profile_only" | "off";
  profile: ProfileSkill[];
}
export interface ProfileSkill {
  name: string;
  version: number;
  files: StartingFile[];
}
export interface TaskStepInput {
  position: number;
  session: number;
  prompt: string;
  /**
   * Pause after saving evidence for a private decision. The last step can exit without waiting.
   */
  await_decision?: boolean;
  reset_workspace?: boolean;
  files?: StartingFile[];
  step_budget?: number | null;
  token_budget?: number | null;
}
export interface StepDecision {
  position: number;
  following: TaskStepInput | null;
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
  /**
   * Provider-reported subset of input_tokens served from cache. Absent or null when unreported.
   */
  cached_input_tokens?: number | null;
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
  session?: number;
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
  session?: number;
}
/**
 * The skills the agent could see.
 */
export interface SkillOffered {
  type: "skill_offered";
  time: Time;
  skills: Skill[];
  session?: number;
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
  session?: number;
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
export interface TaskStepStarted {
  type: "task_step_started";
  time: Time;
  position: number;
  session: number;
  /**
   * Installed paths in input order, including numbered filenames for collisions.
   */
  introduced_files?: WorkspacePath[];
  reset_workspace: boolean;
}
export interface TaskStepEnded {
  type: "task_step_ended";
  time: Time;
  position: number;
  session: number;
  /**
   * A limit_reached or error event says more.
   */
  reason: "finished" | "limit_reached" | "error" | "cancelled";
}
export interface TaskStepSkipped {
  type: "task_step_skipped";
  time: Time;
  position: number;
  session: number;
  reason: string;
}
/**
 * TaskStep grades in order, then the optional whole TaskVersion grade.
 */
export interface AggregateRequest {
  /**
   * @minItems 1
   */
  assessments: AssessmentResult[];
  pass_mark: number;
}
export interface AssessmentResult {
  /**
   * One-based, or null for the whole TaskVersion.
   */
  step: number | null;
  weight?: number;
  required?: boolean;
  stop_on_failure?: boolean;
  status?: "completed" | "budget_reached" | "skipped";
  grade: GradeResult | null;
}
/**
 * The grading service's answer to a grade request.
 */
export interface GradeResult {
  assessments?: AssessmentResult[];
  stopped_at?: number | null;
  passed: boolean;
  /**
   * One for each check, in the order of the request.
   */
  checks: CheckResult[];
  score: number;
  pass_mark: number;
  parts: ScorePart[];
  scoring: Scoring;
  test_runs: TestRun[];
  rubric_result?: RubricResult | null;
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
export interface ScorePart {
  name: string;
  weight: number;
  required: boolean;
  earned: number;
}
export interface AllMustPass {
  rule: "all_must_pass";
}
export interface Weighted {
  rule: "weighted";
  passMark: number;
  rubricWeight: number;
}
export interface TestRun {
  name: string;
  exit_code: number | null;
  output: string;
  passed: number;
  failed: number;
}
export interface RubricResult {
  marks: JudgeMark[];
  score: number;
  pass_mark: number;
  passed: boolean;
  required_met: boolean;
}
export interface JudgeMark {
  id: string;
  met: boolean;
  reason: string;
  quote: string;
  weight: number;
  required: boolean;
}
/**
 * A task version's checks, and what a trial left behind for them to look at.
 */
export interface GradeRequest {
  checks: Check[];
  /**
   * Null when the trial ended without one.
   */
  final_answer: string | null;
  /**
   * The files in the workspace that the checks may look at.
   */
  files: OutputFile[];
  starting_files?: OutputFile[];
  test_runs?: TestRun[];
  scoring?: Scoring1;
  rubric_result?: RubricResult | null;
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
  weight?: number;
  required?: boolean;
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
  weight?: number;
  required?: boolean;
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
  weight?: number;
  required?: boolean;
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
  weight?: number;
  required?: boolean;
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
  weight?: number;
  required?: boolean;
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
  weight?: number;
  required?: boolean;
}
export interface FileAbsent {
  type: "file_absent";
  name: string;
  path: WorkspacePath;
  weight?: number;
  required?: boolean;
}
export interface FileJsonEquals {
  type: "file_json_equals";
  name: string;
  path: WorkspacePath;
  pointer: string;
  expected: unknown;
  weight?: number;
  required?: boolean;
}
export interface OnlyChanged {
  type: "only_changed";
  name: string;
  paths: WorkspacePath[];
  weight?: number;
  required?: boolean;
}
export interface UnitTests {
  type: "unit_tests";
  name: string;
  /**
   * @minItems 1
   */
  test_files: StartingFile[];
  command: string;
  weight?: number;
  required?: boolean;
}
export interface OutputFile {
  path: WorkspacePath;
  size?: number | null;
  /**
   * SHA-256 of the original bytes when the body is omitted and readable.
   */
  sha256?: string | null;
  omitted?: "too_large" | "not_text" | null;
  /**
   * The file's text, or null when it is not UTF-8 text or is too large to carry.
   */
  content: string | null;
}
/**
 * The trial results of an experiment, for the grading service to compare each planned pair.
 */
export interface ComparisonRequest {
  /**
   * The baseline's id, given back where the result names a config.
   */
  baseline: string;
  /**
   * The comparisons planned before the run, each unordered pair once. The correction counts them all. In an exploratory request, the pair that was not planned.
   *
   * @minItems 1
   */
  comparisons: PlannedComparison[];
  /**
   * Each task once: more trials of a task go in its lists and never make it a second task. Every task has the trials of every config compared.
   *
   * @minItems 1
   */
  tasks: ComparedTask[];
  /**
   * The confidence level, such as 0.95. A verdict needs a corrected p-value below 1 minus this level.
   */
  level: number;
  /**
   * The smallest difference that matters, as a fraction: 0.05 is 5 points. Null when none was set, and then no verdict is Same.
   */
  minimum_difference: number | null;
  /**
   * The largest share of a config's trials that may be not scored before there is no verdict. The platform's default is 0.05.
   */
  maximum_unscored: number;
  /**
   * What to do with the trials that are Failed: awaiting diagnosis (ADR-0011). Counting them as failures is the platform's default. Left out, they are treated as not scored.
   */
  awaiting_diagnosis: "count_as_failures" | "leave_out";
  /**
   * Whether the experiment was cancelled. Its figures are worked out, but it has no verdict, and only then may a config have no trials on a task.
   */
  cancelled: boolean;
  /**
   * Whether these comparisons were not planned before the run. Their figures are worked out, uncorrected and at the level asked for, but none has a verdict.
   */
  exploratory: boolean;
  /**
   * Where the random numbers start. The same request with the same seed gives the same result.
   */
  seed: number;
  shared_memory?: string[];
}
/**
 * One config compared with its reference: over all the tasks, and over each group that was planned to have a verdict of its own.
 */
export interface PlannedComparison {
  /**
   * The reference config's id. Null or omitted uses the overall baseline.
   */
  reference?: string | null;
  /**
   * The config's id, given back with its figures.
   */
  config: string;
  /**
   * The groups planned to have a verdict of their own. Each counts as one more comparison in the correction.
   */
  planned_groups: TaskGroup[];
}
/**
 * Tasks that belong together, by one way of grouping them.
 */
export interface TaskGroup {
  /**
   * What the tasks are grouped by, such as agent, grader type or what a task measures.
   */
  grouping: string;
  /**
   * The group's id, such as one agent's.
   */
  group: string;
}
/**
 * One task, with every trial that each config had on it.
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
   * The groups it is in, for the figures by group. A task can be in several, or in none.
   */
  groups: TaskGroup[];
  /**
   * The baseline's trials.
   */
  baseline: ComparedTrial[];
  /**
   * The trials of each config compared with it.
   *
   * @minItems 1
   */
  configs: ConfigTrials[];
}
/**
 * One config's trials on one task.
 */
export interface ConfigTrials {
  /**
   * The config's id.
   */
  config: string;
  /**
   * Its trials.
   */
  trials: ComparedTrial[];
}
/**
 * The grading service's answer to a comparison request. Pass rates, differences and limits are fractions: a difference of 0.04 is 4 points.
 */
export interface ComparisonResult {
  /**
   * One for each planned comparison, in the order of the request.
   *
   * @minItems 1
   */
  comparisons: ComparisonOutcome[];
  /**
   * The pass rate and the secondary figures of each config on its own: the baseline, then the others in the order of the request. They never change a verdict.
   *
   * @minItems 2
   */
  configs: ConfigFigures[];
  /**
   * For each way of grouping, the config that depends most on the group.
   */
  variations: GroupVariation[];
  method: ComparisonMethod;
}
/**
 * What one config shows against its reference. Within this outcome, baseline figures refer to that reference.
 */
export interface ComparisonOutcome {
  /**
   * The id of the reference for this comparison.
   */
  reference: string;
  /**
   * The config's id.
   */
  config: string;
  /**
   * Same when a minimum difference was set and the whole interval lies inside it. Otherwise better or worse when the corrected p-value is below 1 minus the level asked for, and inconclusive when it is not. No verdict when a rule stopped it.
   */
  verdict: "better" | "worse" | "inconclusive" | "same" | "no_verdict";
  /**
   * Every rule that stopped the verdict. Empty when there is one.
   */
  stopped_by: StoppingRule[];
  /**
   * Null when every main task was left out, or there was none.
   */
  main_tasks: MainTasksResult | null;
  /**
   * Null when every other task was left out, or there was none.
   */
  other_tasks: OtherTasksResult | null;
  /**
   * The tasks that were compared, main and other, sorted by their change with the largest drop first. Equal ones are in the order of the request.
   */
  tasks: TaskDifference[];
  /**
   * The tasks left out of both sides, because one side had half or fewer of its trials scored.
   */
  left_out: TaskLeftOut[];
  /**
   * The same figures for each group of tasks, in the order the request first names them.
   */
  groups: GroupOutcome[];
}
/**
 * Too few main tasks were left to compare.
 */
export interface TooFewMainTasks {
  rule: "too_few_main_tasks";
  /**
   * How many there were.
   */
  main_tasks: number;
  /**
   * How many a verdict needs.
   */
  needed: number;
  /**
   * What would fix it, in words.
   */
  fix: string;
}
/**
 * Too large a share of one config's trials was not scored.
 */
export interface TooManyUnscored {
  rule: "too_many_unscored";
  /**
   * The config's id, which can be the baseline's.
   */
  config: string;
  /**
   * Its trials that were not scored, and those left out while they await diagnosis.
   */
  unscored: number;
  /**
   * All its trials.
   */
  trials: number;
  /**
   * The first divided by the second.
   */
  share: number;
  /**
   * The largest share the request allows.
   */
  maximum: number;
  /**
   * What would fix it, in words.
   */
  fix: string;
}
/**
 * The verdict would be another one if every trial that was not scored had failed.
 */
export interface FlipsIfMissingFailed {
  rule: "flips_if_missing_failed";
  /**
   * The verdict without them.
   */
  verdict: "better" | "worse" | "inconclusive" | "same";
  /**
   * The verdict with each of them, in every config, counted as a failure.
   */
  verdict_if_failed: "better" | "worse" | "inconclusive" | "same";
  /**
   * What would fix it, in words.
   */
  fix: string;
}
/**
 * The experiment was cancelled.
 */
export interface ExperimentCancelled {
  rule: "cancelled";
  /**
   * What would fix it, in words.
   */
  fix: string;
}
/**
 * No verdict was planned for this group, or for the whole comparison, before the run.
 */
export interface GroupNotPlanned {
  rule: "not_planned";
  /**
   * What would fix it, in words.
   */
  fix: string;
}
export interface SharedMemory {
  rule: "shared_memory";
  fix: string;
}
/**
 * What the main tasks show. Every task counts the same, however many trials it had.
 */
export interface MainTasksResult {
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
   * The p-value after the Holm correction over the planned comparisons. Null for a group or a comparison with no planned verdict.
   */
  corrected_p_value: number | null;
  /**
   * How many arrangements of signs the test tried.
   */
  arrangements: number;
  /**
   * Whether those were all there are, or a random choice of them.
   */
  every_arrangement: boolean;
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
   * The confidence level: that of the comparison's Holm step, or the one asked for when no verdict was planned.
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
 * What one config shows against the baseline on one group of tasks.
 */
export interface GroupOutcome {
  /**
   * What the tasks are grouped by.
   */
  grouping: string;
  /**
   * The group's id.
   */
  group: string;
  /**
   * Same when a minimum difference was set and the whole interval lies inside it. Otherwise better or worse when the corrected p-value is below 1 minus the level asked for, and inconclusive when it is not. No verdict when a rule stopped it.
   */
  verdict: "better" | "worse" | "inconclusive" | "same" | "no_verdict";
  /**
   * Every rule that stopped the verdict. Empty when there is one.
   */
  stopped_by: StoppingRule[];
  /**
   * Null when every main task was left out, or there was none.
   */
  main_tasks: MainTasksResult | null;
  /**
   * Null when every other task was left out, or there was none.
   */
  other_tasks: OtherTasksResult | null;
}
/**
 * What one config's trials passed, cost and took, over all the tasks and over each group of them.
 */
export interface ConfigFigures {
  /**
   * The config's id, which can be the baseline's.
   */
  config: string;
  pass_rate: MeanPassRate;
  main_pass_rate: MeanPassRate;
  other_pass_rate: MeanPassRate;
  figures: SecondaryFigures;
  /**
   * The change from the baseline. Null for the baseline itself.
   */
  changes: ChangesFromBaseline | null;
  /**
   * The same figures for each group of tasks, in the order the request first names them.
   */
  groups: GroupFigures[];
}
/**
 * One config's figures minus the baseline's on the same tasks, each as it is given. Null when either is missing.
 */
export interface ChangesFromBaseline {
  /**
   * Of the pass rate over all the tasks.
   */
  pass_rate: number | null;
  /**
   * Of the pass rate over the main tasks.
   */
  main_pass_rate: number | null;
  /**
   * Of the pass rate over the other tasks.
   */
  other_pass_rate: number | null;
  /**
   * Of the cost per trial.
   */
  cost_per_trial_usd: number | null;
  /**
   * Of the cost per passed task.
   */
  cost_per_passed_task_usd: number | null;
  /**
   * Of the median time.
   */
  median_duration_ms: number | null;
  /**
   * Of the tokens per trial.
   */
  tokens_per_trial: number | null;
}
/**
 * What one config's trials on one group of tasks passed, cost and took.
 */
export interface GroupFigures {
  /**
   * What the tasks are grouped by.
   */
  grouping: string;
  /**
   * The group's id.
   */
  group: string;
  pass_rate: MeanPassRate;
  main_pass_rate: MeanPassRate;
  other_pass_rate: MeanPassRate;
  figures: SecondaryFigures;
  /**
   * The change from the baseline. Null for the baseline itself.
   */
  changes: ChangesFromBaseline | null;
}
/**
 * The config whose pass rate varies most across the groups of one grouping. The pass rates are the ones given for that config on those groups.
 */
export interface GroupVariation {
  /**
   * What the tasks are grouped by.
   */
  grouping: string;
  /**
   * The config's id, which can be the baseline's.
   */
  config: string;
  highest: GroupPassRate;
  lowest: GroupPassRate;
  /**
   * The highest minus the lowest.
   */
  difference: number;
}
/**
 * One config's pass rate on one group.
 */
export interface GroupPassRate {
  /**
   * The group's id.
   */
  group: string;
  /**
   * The mean of the tasks' pass rates.
   */
  pass_rate: number;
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
   * How the p-values are corrected for several comparisons. With m comparisons, the interval of the k-th smallest p-value has the level 1 - (1 - level) / (m - k + 1).
   */
  correction: "holm";
  /**
   * How many planned comparisons the correction counts, those of one group included. Zero for an exploratory request.
   */
  comparisons: number;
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
 * The design of an experiment and the true effects to try it on, for the grading service to say how often it gives each verdict when the right answer is known.
 */
export interface StatisticalCalibrationRequest {
  /**
   * The main tasks of the design.
   */
  tasks: number;
  /**
   * Trials per main task, for each config.
   */
  trials: number;
  /**
   * The ordered planned pairs. The first compared config has the true effect wherever it occurs. Without pairs, all comparisons share one baseline and have distinct compared configs.
   *
   * @maxItems 100
   */
  pairs?: CalibrationPair[];
  /**
   * The number of planned comparisons in the correction.
   */
  comparisons: number;
  /**
   * The true effects, each simulated by itself.
   *
   * @minItems 1
   * @maxItems 10
   */
  effects: TrueEffect[];
  /**
   * How much the change varies between tasks, as a standard deviation. Zero when every task has the pass rates of the effect.
   */
  variation: number;
  /**
   * The confidence level of the experiment, such as 0.95.
   */
  level: number;
  /**
   * How many runs of the experiment to simulate for each effect.
   */
  runs: number;
  /**
   * Where the random numbers start. The same request with the same seed gives the same result.
   */
  seed: number;
}
export interface CalibrationPair {
  reference: string;
  config: string;
}
/**
 * The mean pass rates over the main tasks that simulated trials are drawn from. No effect when the two are equal.
 */
export interface TrueEffect {
  /**
   * The baseline's, such as 0.2.
   */
  baseline_pass_rate: number;
  /**
   * That of the config compared with it, such as 0.8.
   */
  config_pass_rate: number;
}
/**
 * The grading service's answer to a statistical calibration request.
 */
export interface StatisticalCalibrationResult {
  /**
   * What each true effect gave, in the order of the request.
   *
   * @minItems 1
   */
  effects: CalibratedEffect[];
  /**
   * Simulated runs for each effect.
   */
  runs: number;
  method: ComparisonMethod;
}
/**
 * What the simulated runs of one true effect gave. Every share is a fraction of the runs.
 */
export interface CalibratedEffect {
  effect: TrueEffect;
  verdicts: VerdictShares;
  /**
   * The share of runs in which at least one comparison with no true difference was better or worse. Null when every comparison has a true difference.
   */
  any_false_verdict: number | null;
  interval: IntervalCoverage;
  /**
   * Every rule that stopped a verdict of the first comparison. Empty when none did.
   */
  stopped_by: StoppingRule[];
}
/**
 * How often the first comparison, the one with the true effect, got each verdict. No minimum difference is set, so none is Same.
 */
export interface VerdictShares {
  /**
   * The share of runs that were better.
   */
  better: number;
  /**
   * The share of runs that were worse.
   */
  worse: number;
  /**
   * The share of runs that were inconclusive.
   */
  inconclusive: number;
  /**
   * The share of runs that a rule stopped.
   */
  no_verdict: number;
}
/**
 * How often the interval of the first comparison held the true difference.
 */
export interface IntervalCoverage {
  /**
   * The share of runs that should hold it: the confidence level of the interval, as a mean over the runs, because the Holm step can differ from run to run.
   */
  level: number;
  /**
   * The share of runs that did hold it.
   */
  coverage: number;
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
  memory_files?: StartingFile[] | null;
  steps?: StepOutput[];
}
export interface StepOutput {
  position: number;
  /**
   * The step instruction given to the harness. File contents stay in the workspace.
   */
  prompt?: string | null;
  status: "completed" | "budget_reached" | "interrupted";
  starting_files: StartingFile[];
  /**
   * Pre-step files whose bodies could not be carried as text.
   */
  omitted_starting_files?: OutputFile[];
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
   * Use this harness for the sample config.
   */
  default?: boolean;
  /**
   * Older releases installed beside the newest.
   */
  other_versions?: string[];
  /**
   * Its runner image, without a tag.
   */
  image: string;
  /**
   * Executable and arguments for process protocol v1. Omit to load the in-process adapter.
   *
   * @minItems 1
   */
  command?: string[] | null;
}
export interface JudgeRequest {
  timeout_seconds?: number;
  scope?: "step" | "task";
  trajectory?: JudgeTurn[];
  question: string;
  reasoning: string;
  answer: string;
  /**
   * @minItems 1
   */
  criteria: Criterion[];
  pass_mark: number;
  reply: string;
  files: StartingFile[];
  model: string;
  gateway: string;
  token: string;
}
/**
 * Only the prompts and evidence the judge can see, never another assessment.
 */
export interface JudgeTurn {
  session: number;
  prompt: string;
  reply: string;
  files: StartingFile[];
  removed_files: WorkspacePath[];
}
export interface Criterion {
  id: string;
  text: string;
  weight: number;
  required: boolean;
  passExample: string;
  failExample: string;
}
export interface JudgeResult {
  rubric_result: RubricResult | null;
  attempts: number;
}
/**
 * Verify submitted marks against the scoped evidence and apply the saved Rubric. Supply an empty marks array only when there is no text to quote.
 */
export interface JudgeMarksRequest {
  scope: "step" | "task";
  trajectory: JudgeTurn[];
  /**
   * @minItems 1
   */
  criteria: Criterion[];
  pass_mark: number;
  reply: string;
  files: StartingFile[];
  marks: SubmittedMark[];
}
/**
 * The Judge supplies only its decision and evidence for one Criterion.
 */
export interface SubmittedMark {
  id: string;
  met: boolean;
  reason: string;
  quote: string;
}
export interface JudgeAgreementRequest {
  /**
   * @minItems 1
   */
  replies: MarkedReply[];
}
export interface MarkedReply {
  number: number;
  known_bad: boolean;
  passed: boolean;
  /**
   * @minItems 1
   */
  marks: LabelledMark[];
}
export interface LabelledMark {
  id: string;
  human: boolean;
  judge: boolean;
  note: string;
}
export interface JudgeAgreementResult {
  agreement: number;
  agreed: number;
  total: number;
  kappa: number | null;
  lower: number | null;
  upper: number | null;
  method: string;
  bad_failed: number;
  bad_total: number;
  eligible: boolean;
  disagreements: Disagreement[];
  lenient: number;
  strict: number;
}
export interface Disagreement {
  number: number;
  id: string;
  human: boolean;
  judge: boolean;
  note: string;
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
export declare function isAggregateRequest(value: unknown): value is AggregateRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseAggregateRequest(value: unknown): AggregateRequest;
export declare function isAssessmentResult(value: unknown): value is AssessmentResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseAssessmentResult(value: unknown): AssessmentResult;
export declare function isGradeResult(value: unknown): value is GradeResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGradeResult(value: unknown): GradeResult;
export declare function isCheckResult(value: unknown): value is CheckResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseCheckResult(value: unknown): CheckResult;
export declare function isComparisonRequest(value: unknown): value is ComparisonRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparisonRequest(value: unknown): ComparisonRequest;
export declare function isPlannedComparison(value: unknown): value is PlannedComparison;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parsePlannedComparison(value: unknown): PlannedComparison;
export declare function isTaskGroup(value: unknown): value is TaskGroup;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskGroup(value: unknown): TaskGroup;
export declare function isComparedTask(value: unknown): value is ComparedTask;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparedTask(value: unknown): ComparedTask;
export declare function isConfigTrials(value: unknown): value is ConfigTrials;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseConfigTrials(value: unknown): ConfigTrials;
export declare function isComparedTrial(value: unknown): value is ComparedTrial;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparedTrial(value: unknown): ComparedTrial;
export declare function isComparisonResult(value: unknown): value is ComparisonResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparisonResult(value: unknown): ComparisonResult;
export declare function isComparisonOutcome(value: unknown): value is ComparisonOutcome;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseComparisonOutcome(value: unknown): ComparisonOutcome;
export declare function isGroupOutcome(value: unknown): value is GroupOutcome;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGroupOutcome(value: unknown): GroupOutcome;
export declare function isStoppingRule(value: unknown): value is StoppingRule;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseStoppingRule(value: unknown): StoppingRule;
export declare function isTooFewMainTasks(value: unknown): value is TooFewMainTasks;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTooFewMainTasks(value: unknown): TooFewMainTasks;
export declare function isTooManyUnscored(value: unknown): value is TooManyUnscored;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTooManyUnscored(value: unknown): TooManyUnscored;
export declare function isFlipsIfMissingFailed(value: unknown): value is FlipsIfMissingFailed;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFlipsIfMissingFailed(value: unknown): FlipsIfMissingFailed;
export declare function isExperimentCancelled(value: unknown): value is ExperimentCancelled;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseExperimentCancelled(value: unknown): ExperimentCancelled;
export declare function isGroupNotPlanned(value: unknown): value is GroupNotPlanned;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGroupNotPlanned(value: unknown): GroupNotPlanned;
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
export declare function isConfigFigures(value: unknown): value is ConfigFigures;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseConfigFigures(value: unknown): ConfigFigures;
export declare function isChangesFromBaseline(value: unknown): value is ChangesFromBaseline;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseChangesFromBaseline(value: unknown): ChangesFromBaseline;
export declare function isGroupFigures(value: unknown): value is GroupFigures;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGroupFigures(value: unknown): GroupFigures;
export declare function isMeanPassRate(value: unknown): value is MeanPassRate;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMeanPassRate(value: unknown): MeanPassRate;
export declare function isKnownPassRate(value: unknown): value is KnownPassRate;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseKnownPassRate(value: unknown): KnownPassRate;
export declare function isPassRateInterval(value: unknown): value is PassRateInterval;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parsePassRateInterval(value: unknown): PassRateInterval;
export declare function isMissingPassRate(value: unknown): value is MissingPassRate;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMissingPassRate(value: unknown): MissingPassRate;
export declare function isSecondaryFigures(value: unknown): value is SecondaryFigures;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSecondaryFigures(value: unknown): SecondaryFigures;
export declare function isSecondaryFigure(value: unknown): value is SecondaryFigure;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSecondaryFigure(value: unknown): SecondaryFigure;
export declare function isKnownFigure(value: unknown): value is KnownFigure;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseKnownFigure(value: unknown): KnownFigure;
export declare function isFigureInterval(value: unknown): value is FigureInterval;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFigureInterval(value: unknown): FigureInterval;
export declare function isMissingFigure(value: unknown): value is MissingFigure;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMissingFigure(value: unknown): MissingFigure;
export declare function isGroupVariation(value: unknown): value is GroupVariation;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGroupVariation(value: unknown): GroupVariation;
export declare function isGroupPassRate(value: unknown): value is GroupPassRate;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGroupPassRate(value: unknown): GroupPassRate;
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
export declare function isCalibrationPair(value: unknown): value is CalibrationPair;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseCalibrationPair(value: unknown): CalibrationPair;
export declare function isStatisticalCalibrationRequest(value: unknown): value is StatisticalCalibrationRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseStatisticalCalibrationRequest(value: unknown): StatisticalCalibrationRequest;
export declare function isTrueEffect(value: unknown): value is TrueEffect;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrueEffect(value: unknown): TrueEffect;
export declare function isStatisticalCalibrationResult(value: unknown): value is StatisticalCalibrationResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseStatisticalCalibrationResult(value: unknown): StatisticalCalibrationResult;
export declare function isCalibratedEffect(value: unknown): value is CalibratedEffect;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseCalibratedEffect(value: unknown): CalibratedEffect;
export declare function isVerdictShares(value: unknown): value is VerdictShares;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseVerdictShares(value: unknown): VerdictShares;
export declare function isIntervalCoverage(value: unknown): value is IntervalCoverage;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseIntervalCoverage(value: unknown): IntervalCoverage;
export declare function isTrialOutput(value: unknown): value is TrialOutput;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialOutput(value: unknown): TrialOutput;
export declare function isGatewayError(value: unknown): value is GatewayError;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGatewayError(value: unknown): GatewayError;
export declare function isHarnessManifest(value: unknown): value is HarnessManifest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseHarnessManifest(value: unknown): HarnessManifest;
export declare function isTrialMemory(value: unknown): value is TrialMemory;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialMemory(value: unknown): TrialMemory;
export declare function isProfileSkill(value: unknown): value is ProfileSkill;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseProfileSkill(value: unknown): ProfileSkill;
export declare function isTrialSkills(value: unknown): value is TrialSkills;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialSkills(value: unknown): TrialSkills;
export declare function isSharedMemory(value: unknown): value is SharedMemory;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSharedMemory(value: unknown): SharedMemory;
export declare function isFileAbsent(value: unknown): value is FileAbsent;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFileAbsent(value: unknown): FileAbsent;
export declare function isFileJsonEquals(value: unknown): value is FileJsonEquals;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseFileJsonEquals(value: unknown): FileJsonEquals;
export declare function isOnlyChanged(value: unknown): value is OnlyChanged;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseOnlyChanged(value: unknown): OnlyChanged;
export declare function isUnitTests(value: unknown): value is UnitTests;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseUnitTests(value: unknown): UnitTests;
export declare function isTestRun(value: unknown): value is TestRun;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTestRun(value: unknown): TestRun;
export declare function isAllMustPass(value: unknown): value is AllMustPass;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseAllMustPass(value: unknown): AllMustPass;
export declare function isWeighted(value: unknown): value is Weighted;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseWeighted(value: unknown): Weighted;
export declare function isScoring(value: unknown): value is Scoring;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseScoring(value: unknown): Scoring;
export declare function isScorePart(value: unknown): value is ScorePart;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseScorePart(value: unknown): ScorePart;
export declare function isCriterion(value: unknown): value is Criterion;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseCriterion(value: unknown): Criterion;
export declare function isSubmittedMark(value: unknown): value is SubmittedMark;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseSubmittedMark(value: unknown): SubmittedMark;
export declare function isJudgeMark(value: unknown): value is JudgeMark;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseJudgeMark(value: unknown): JudgeMark;
export declare function isRubricResult(value: unknown): value is RubricResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseRubricResult(value: unknown): RubricResult;
export declare function isJudgeTurn(value: unknown): value is JudgeTurn;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseJudgeTurn(value: unknown): JudgeTurn;
export declare function isJudgeRequest(value: unknown): value is JudgeRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseJudgeRequest(value: unknown): JudgeRequest;
export declare function isJudgeMarksRequest(value: unknown): value is JudgeMarksRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseJudgeMarksRequest(value: unknown): JudgeMarksRequest;
export declare function isJudgeResult(value: unknown): value is JudgeResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseJudgeResult(value: unknown): JudgeResult;
export declare function isLabelledMark(value: unknown): value is LabelledMark;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseLabelledMark(value: unknown): LabelledMark;
export declare function isMarkedReply(value: unknown): value is MarkedReply;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseMarkedReply(value: unknown): MarkedReply;
export declare function isJudgeAgreementRequest(value: unknown): value is JudgeAgreementRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseJudgeAgreementRequest(value: unknown): JudgeAgreementRequest;
export declare function isDisagreement(value: unknown): value is Disagreement;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseDisagreement(value: unknown): Disagreement;
export declare function isJudgeAgreementResult(value: unknown): value is JudgeAgreementResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseJudgeAgreementResult(value: unknown): JudgeAgreementResult;
export declare function isRunTask(value: unknown): value is RunTask;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseRunTask(value: unknown): RunTask;
export declare function isRunFiguresRequest(value: unknown): value is RunFiguresRequest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseRunFiguresRequest(value: unknown): RunFiguresRequest;
export declare function isRunMeasures(value: unknown): value is RunMeasures;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseRunMeasures(value: unknown): RunMeasures;
export declare function isRunReliability(value: unknown): value is RunReliability;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseRunReliability(value: unknown): RunReliability;
export declare function isRunFiguresResult(value: unknown): value is RunFiguresResult;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseRunFiguresResult(value: unknown): RunFiguresResult;
export declare function isTaskStepInput(value: unknown): value is TaskStepInput;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskStepInput(value: unknown): TaskStepInput;
export declare function isStepDecision(value: unknown): value is StepDecision;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseStepDecision(value: unknown): StepDecision;
export declare function isStepOutput(value: unknown): value is StepOutput;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseStepOutput(value: unknown): StepOutput;
export declare function isTaskStepStarted(value: unknown): value is TaskStepStarted;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskStepStarted(value: unknown): TaskStepStarted;
export declare function isTaskStepEnded(value: unknown): value is TaskStepEnded;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskStepEnded(value: unknown): TaskStepEnded;
export declare function isTaskStepSkipped(value: unknown): value is TaskStepSkipped;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTaskStepSkipped(value: unknown): TaskStepSkipped;
