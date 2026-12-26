// Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.
/**
 * What crosses between the TypeScript and Python sides (ADR-0001). Every field is required; one with nothing to say is null.
 */
export type Contract = TrialSpec | TraceEvent;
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
   * How the call ended. A call refused over a budget never reached the model.
   */
  ending: "answered" | "refused_over_budget" | "provider_fault" | "refused_by_model" | "context_limit_passed";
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

export declare class ContractError extends Error {}
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialSpec(value: unknown): TrialSpec;
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTraceEvent(value: unknown): TraceEvent;
