import { parseTraceEvent } from '@goblet/contracts';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { lastAttempt } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start({ RETRY_WAIT_SECONDS: '0.1' });
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

/** The row each model call in a trial's traces should have. */
function callsInTraces({ attempts }: TrialAnswer) {
  return attempts.flatMap(({ number, trace }) =>
    trace.flatMap((entry, index) => {
      const event = parseTraceEvent(entry);
      if (event.type !== 'model_call') return [];
      return {
        attempt: number,
        position: index + 1,
        purpose: 'agent',
        modelAskedFor: event.settings_sent.model,
        realModel: event.real_model,
        inputTokens: event.input_tokens,
        outputTokens: event.output_tokens,
        costUsd: event.cost_usd,
        durationMs: event.duration_ms,
        rateLimitWaitMs: event.rate_limit_wait_ms,
        retries: event.retries,
        ending: event.ending,
      };
    }),
  );
}

test('a trial gives the number, the tokens and the cost of its model calls', async () => {
  const trial = await platform.runTrial('Priced calls');

  const totals = { modelCalls: 2, inputTokens: 2_100, outputTokens: 30, costUsd: 0.3 };
  expect(trial).toMatchObject({ result: 'passed', totals });
  expect(lastAttempt(trial)).toMatchObject({ totals });
});

test('one call with no reported cost makes the cost of the trial unknown', async () => {
  const trial = await platform.runTrial('Missing price');

  expect(trial).toMatchObject({
    result: 'passed',
    totals: { modelCalls: 2, inputTokens: 2_100, outputTokens: 30, costUsd: null },
  });
});

test('a call refused over a budget used nothing, so it hides no total', async () => {
  const trial = await platform.runTrial('Overspend');

  expect(trial).toMatchObject({
    result: 'failed_out_of_budget',
    totals: { modelCalls: 2, inputTokens: 1_000, outputTokens: 1_000_000 },
  });
});

test('a trial that was tried again keeps the calls of every attempt, each with its own', async () => {
  const trial = await platform.runTrial('Stop from inside');

  expect(trial).toMatchObject({
    result: 'not_scored_container_fault',
    totals: { modelCalls: 4, inputTokens: 4_000, outputTokens: 120, costUsd: null },
  });
  const totals = { modelCalls: 1, inputTokens: 1_000, outputTokens: 30, costUsd: null };
  expect(trial.attempts).toMatchObject(
    [1, 2, 3, 4].map((number) => ({ number, state: 'fault', totals })),
  );
});

// No route shows these rows one by one: see Test seams in docs/agents/workflow.md.
test('each model call has one row, with the figures of its trace event', async () => {
  const names = ['Priced calls', 'Rate limit', 'Provider outage', 'Overspend', 'Context limit'];
  const trials = await Promise.all(names.map((name) => platform.runTrial(name)));

  for (const trial of trials) {
    const calls = callsInTraces(trial);
    expect(calls, trial.task.name).not.toHaveLength(0);
    expect(await platform.readModelCallRows(trial.id), trial.task.name).toEqual(calls);
  }
});

test('trials from before the table have their rows after the migration', async () => {
  // The trace of the first holds characters that PostgreSQL cannot take out of JSON as text.
  const trials = [await platform.runTrial('Odd text'), await platform.runTrial('Priced calls')];

  await platform.migrateModelCallsAgain();

  for (const trial of trials) {
    expect(await platform.readTrial(trial.id)).toEqual(trial);
    expect(await platform.readModelCallRows(trial.id)).toEqual(callsInTraces(trial));
  }
});
