import { ExitCode, type Settings } from '@goblet/contracts';
import type { AttemptState, TrialResult } from '../generated/prisma/client.js';
import type { AttemptRecord } from './model-gateway.js';

/** How an attempt ended, and why. */
export interface Ending {
  state: Exclude<AttemptState, 'running' | 'graded'>;
  /** Null when grading has still to decide. */
  result: TrialResult | null;
  /** In plain words, for people. */
  reason: string | null;
}

/** What is known about an attempt whose container has ended. */
export interface Evidence {
  record: AttemptRecord;
  requested: Settings;
  exitCode: number;
  outOfMemory: boolean;
  diskFull: boolean;
  timeLimitPassed: boolean;
  hasOutput: boolean;
}

export function containerFault(reason: string): Ending {
  return { state: 'fault', result: 'not_scored_container_fault', reason };
}

/** Reads the trial result from the evidence. The order matters: the first cause that holds wins. */
export function decideEnding(evidence: Evidence): Ending {
  const { record, exitCode, outOfMemory, diskFull, timeLimitPassed, hasOutput } = evidence;
  const names = {
    model: 'model',
    temperature: 'temperature',
    thinking_effort: 'thinkingEffort',
    max_output_tokens: 'maxOutputTokens',
  };
  for (const { settings_sent: sent, ending } of record.calls) {
    if (ending === 'refused_over_budget') continue;
    for (const key of ['model', 'temperature', 'thinking_effort', 'max_output_tokens'] as const) {
      if (sent[key] !== evidence.requested[key]) {
        return {
          state: 'fault',
          result: 'not_scored_settings_mismatch',
          reason: 'The recorded ' + names[key] + ' differs from the config.',
        };
      }
    }
  }
  if (record.provider_fault !== null) {
    return {
      state: 'fault',
      result: 'not_scored_provider_fault',
      reason:
        record.provider_fault === 'proxy_link_not_set'
          ? 'No proxy link is set, so no model can be called.'
          : 'The model could not be reached, for a reason that is not in the request.',
    };
  }
  if (outOfMemory || diskFull) {
    const used = outOfMemory ? 'memory' : 'disk';
    return {
      state: 'fault',
      result: 'failed_broke_container',
      reason: `The agent used up the ${used} it was given.`,
    };
  }
  if (timeLimitPassed) {
    return {
      state: 'timed_out',
      result: 'failed_out_of_budget',
      reason: 'The trial reached its time limit.',
    };
  }
  if (record.over_budget !== null || exitCode === ExitCode.budget_reached) {
    const budget = record.over_budget === null ? 'a budget' : `its budget of ${record.over_budget}`;
    return {
      state: 'completed',
      result: 'failed_out_of_budget',
      reason: `The trial reached ${budget}.`,
    };
  }
  if (record.stopped_by_model !== null) {
    return {
      state: 'completed',
      result: 'failed_model_refused',
      reason:
        record.stopped_by_model === 'model_refused'
          ? 'The model refused the request.'
          : "The conversation passed the model's context limit.",
    };
  }
  if (exitCode === ExitCode.harness_error) {
    return {
      state: 'fault',
      result: 'failed_harness_crash',
      reason: 'The harness stopped by itself, before it was done.',
    };
  }
  if (exitCode !== ExitCode.finished) {
    // A stop nobody here asked for is one of these.
    return containerFault(`The container ended with code ${String(exitCode)}.`);
  }
  if (!hasOutput) return containerFault('The container ended without its output.');
  return { state: 'completed', result: null, reason: null };
}
