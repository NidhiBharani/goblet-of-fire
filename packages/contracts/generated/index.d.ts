// Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.
/**
 * What crosses between the TypeScript and Python sides (ADR-0001). Every field is required; one with nothing to say is null.
 */
export type Contract =
  TrialSpec | TraceEvent | ExitCode | GradeRequest | GradeResult | TrialOutput | GatewayError | HarnessManifest;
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
export declare function isTrialOutput(value: unknown): value is TrialOutput;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialOutput(value: unknown): TrialOutput;
export declare function isGatewayError(value: unknown): value is GatewayError;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseGatewayError(value: unknown): GatewayError;
export declare function isHarnessManifest(value: unknown): value is HarnessManifest;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseHarnessManifest(value: unknown): HarnessManifest;
