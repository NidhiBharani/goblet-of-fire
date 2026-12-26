import { z } from 'zod';
import type { TrialAnswer } from '../src/trials/trial.schema.js';

type Attempt = TrialAnswer['attempts'][number];

export function lastAttempt(trial: TrialAnswer): Attempt {
  const last = trial.attempts.at(-1);
  if (!last) throw new Error('The trial has no attempt');
  return last;
}

export function typesIn({ trace }: Attempt): string[] {
  return trace.map(({ type }) => type);
}

/** What the agent's tools gave back, as the trace has it. */
export function toolOutput(trial: TrialAnswer): string {
  return lastAttempt(trial)
    .trace.filter(({ type }) => type === 'tool_result')
    .map((event) => z.string().parse(event['output']))
    .join('');
}

export function usesATool(trial: TrialAnswer): boolean {
  return trial.attempts.some((attempt) => typesIn(attempt).includes('tool_call'));
}

/** Everything a trial shows but its trace and what it ran. */
export function outcome({ state, result, attempts }: TrialAnswer) {
  return {
    state,
    result,
    attempts: attempts.map(({ number, state, ending }) => ({ number, state, ending })),
  };
}

export function oneAttempt(state: TrialAnswer['state'], result: TrialAnswer['result']) {
  return { state, result, attempts: [{ number: 1, state, ending: result }] };
}

/** A fault of the platform is tried three times more, each a new attempt of the same trial. */
export function fourAttempts(result: TrialAnswer['result']) {
  const attempts = [1, 2, 3, 4].map((number) => ({ number, state: 'fault', ending: result }));
  return { state: 'fault', result, attempts };
}
