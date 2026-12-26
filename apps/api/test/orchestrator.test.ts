import { afterAll, beforeAll, expect, test } from 'vitest';
import { WholePlatform } from './whole-platform.js';

let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start();
});

afterAll(async () => {
  await platform.stop();
});

test('a started trial runs in its own container and ends with its trace and output saved', async () => {
  const trial = await platform.runTrial('Order total');

  expect(trial).toMatchObject({ state: 'completed', result: null, networkPolicy: 'no_internet' });
  expect(trial.attempts).toMatchObject([
    {
      number: 1,
      state: 'completed',
      ending: null,
      reason: null,
      output: { finalAnswer: 'The total is 42.', changedFiles: [], removedFiles: [] },
    },
  ]);
  const trace = trial.attempts[0]?.trace ?? [];
  expect(trace.map((event) => event['sender'] ?? event.type)).toEqual([
    'session_started',
    'system',
    'user',
    'model_call',
    'assistant',
    'session_ended',
  ]);
  await platform.waitUntilClean();
});
