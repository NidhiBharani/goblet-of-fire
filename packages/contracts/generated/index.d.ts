// Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.
/**
 * What crosses between the TypeScript and Python sides (ADR-0001). Every field is required; one with nothing to say is null.
 */
export type Contract = TrialSpec;
/**
 * A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
 */
export type WorkspacePath = string;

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

export declare class ContractError extends Error {}
/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parseTrialSpec(value: unknown): TrialSpec;
