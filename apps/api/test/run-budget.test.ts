import { expect, test } from 'vitest';
import { z } from 'zod';
import { matrixAnswerSchema } from '../src/experiments/matrix.schema.js';
import { channelPair } from './channel-pair.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { oneAttempt, outcome } from './trial-answers.js';
import {
  projectBudgetSchema,
  experimentProgressSchema,
} from '../src/experiments/options.schema.js';
import {
  platform,
  start,
  follow,
  readTrials,
  readEvents,
  stateInList,
  waitForCounts,
} from './run-fixture.js';

test('a matrix estimates matching settings from earlier trials without sharing their private IDs', async () => {
  const { admin, engineer, project } = platform;
  const root = '/api/projects/' + project;
  const { pair, model } = await channelPair(admin, root, 'Estimate from use');
  for (const task of ['Priced calls', 'Order total']) {
    const { versionId: taskVersionId } = await platform.readTask(task);
    const started = await engineer.call('POST', root + '/trials', { ...pair, taskVersionId });
    expect(started.status).toBe(202);
    await platform.waitForEnd(z.object({ id: z.guid() }).parse(started.body).id);
  }
  const address = await makeDraft(admin, project, { main: ['Order total'] });
  const { name, plan } = await readExperiment(admin, address);
  plan.prices[model.modelEntryVersionId] = { inputUsdPerMillion: 1, outputUsdPerMillion: 5 };
  expect((await admin.call('PUT', address, { name, plan })).status).toBe(200);
  const request = {
    modelConfigVersionIds: [pair.modelConfigVersionId],
    harnessConfigVersionIds: [pair.harnessConfigVersionId],
    settings: { stepBudget: [30, 20] },
  };
  // (2100 + 1000)/2 input and (30 + 10)/2 output at $1 and $5 per million.
  const expected = [
    {
      source: 'earlier trials',
      averages: { inputTokens: 1550, outputTokens: 20 },
      costUsd: 0.00165,
    },
    { source: 'platform default', tokens: 60000, costUsd: 0.1 },
  ];
  for (const path of ['/matrix/preview', '/matrix']) {
    const result = matrixAnswerSchema.parse(
      (await admin.call('POST', address + path, request)).body,
    );
    expect(result.estimate.configs).toMatchObject(expected);
  }
  const draft = await readExperiment(admin, address);
  expect(draft.estimate?.configs).toMatchObject(expected);
  expect(Object.keys(draft.trialAverages ?? {})).toEqual([draft.plan.baselineId]);
  expect((await admin.call('POST', address + '/start')).status).toBe(202);
  expect((await follow(address)).at(-1)?.estimate).toEqual(draft.estimate);
});

test('the estimate uses earlier trials of the config version and stays fixed at the lock', async () => {
  await platform.runTrial('Priced calls', 'Fewer steps');
  await platform.runTrial('Order total', 'Fewer steps');
  const address = await makeDraft(platform.admin, platform.project, {
    main: ['Order total'],
    compared: ['Fewer steps'],
  });
  const { estimate } = await readExperiment(platform.admin, address);
  // (2100 + 1000)/2 input tokens and (30 + 10)/2 output tokens.
  const fewer = estimate?.configs[1];
  expect(fewer).toMatchObject({
    source: 'earlier trials',
    averages: { inputTokens: 1550, outputTokens: 20 },
    tokens: 1570,
  });
  expect(fewer?.averages.seconds).toBeGreaterThan(0);
  expect(fewer?.averages.seconds).toBeLessThan(71.25);
  expect((await platform.admin.call('POST', address + '/start')).status).toBe(202);
  expect((await follow(address)).at(-1)?.estimate).toEqual(estimate);
});

test('the estimate uses plan prices, but the spending cap counts reported cost first and pauses new starts', async () => {
  const address = await makeDraft(platform.admin, platform.project, {
    main: ['Missing price'],
    baseline: 'Script tools',
    compared: ['Script comparison'],
    trialsPerTask: { main: 2, other: 1 },
    execution: { concurrentTrials: 2 },
  });
  const { plan, name, estimate } = await readExperiment(platform.admin, address);
  const prices = Object.fromEntries(
    (estimate?.configs ?? []).map(({ modelEntryId }) => [
      modelEntryId,
      { inputUsdPerMillion: 1, outputUsdPerMillion: 5 },
    ]),
  );
  const cap = { unit: 'usd', amount: 0.1 };
  const execution = { ...plan.execution, spendingCap: cap };
  expect(
    (await platform.admin.call('PUT', address, { name, plan: { ...plan, execution, prices } }))
      .status,
  ).toBe(200);
  expect((await platform.admin.call('POST', address + '/start')).status).toBe(202);
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'paused',
    pause: { reason: 'spending cap reached', by: null },
  });
  const paused = await waitForCounts(address, ({ running }) => running === 0);
  // Two trials already going. Each reports $0.10, then 1100 input and 10 output
  // without a price. $0.10 + (1100 + 10 x 5)/1M = $0.10115.
  expect(paused).toMatchObject({
    budget: { cap, costUsd: 0.2023, tokens: 4260 },
    lock: { trials: { finished: 2, waiting: 2 } },
  });
  expect(paused.budget?.shareUsed).toBeCloseTo(2.023);
  const raise = async (amount: number) =>
    platform.admin.call('PUT', address + '/spending-cap', { unit: 'usd', amount });
  expect((await platform.admin.call('POST', address + '/resume')).status).toBe(409);
  expect((await raise(0.2)).status).toBe(409);
  expect((await raise(0.2023)).status).toBe(409);
  const budgetPath = '/api/projects/' + platform.project + '/budget';
  const used = z
    .object({ spentUsd: z.number() })
    .parse((await platform.admin.call('GET', budgetPath)).body);
  await platform.admin.call('PUT', budgetPath, { amountUsd: used.spentUsd + 0.81 });
  expect((await raise(1.02)).status).toBe(409);
  expect(await raise(1)).toMatchObject({ status: 200, body: { state: 'running', pause: null } });
  const changed = await readExperiment(platform.admin, address);
  expect(changed.review.overrides).toContainEqual(
    expect.objectContaining({ setting: 'spendingCap', value: '$1.00' }),
  );
  expect((await platform.admin.call('GET', address + '/repeat-preview')).body).toMatchObject({
    plan: { execution: { spendingCap: { unit: 'usd', amount: 1 } } },
  });
  await platform.admin.call('PUT', budgetPath, { amountUsd: null });
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'completed',
    budget: { costUsd: 0.4046, tokens: 8520, shareUsed: 0.4046 },
  });
  expect((await readTrials(address)).map(outcome)).toEqual(
    Array.from({ length: 4 }, () => oneAttempt('graded', 'passed')),
  );
  expect(await readEvents(address)).toMatchObject([
    { type: 'started' },
    { type: 'paused', reason: 'spending cap reached' },
    { type: 'spending_cap_changed', from: cap, to: { unit: 'usd', amount: 1 } },
    { type: 'resumed' },
    { type: 'completed' },
  ]);
});

test('a token cap counts calls of all attempts, even when their cost is unknown', async () => {
  // Stop from inside uses 1000 input and 30 output on each of four attempts.
  const address = await start({
    main: ['Stop from inside'],
    baseline: 'Script tools',
    execution: { concurrentTrials: 1, spendingCap: { unit: 'tokens', amount: 4120 } },
    compared: ['Script comparison'],
  });
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'paused',
    pause: { reason: 'spending cap reached' },
    budget: { tokens: 4120, costUsd: null, shareUsed: 1 },
    lock: { trials: { waiting: 1, notScored: 1 } },
  });
  expect((await readTrials(address)).map(({ attempts }) => attempts.length)).toEqual([4, 0]);
  const budget = '/api/projects/' + platform.project + '/budget';
  try {
    expect((await platform.admin.call('PUT', budget, { amountUsd: 0 })).status).toBe(200);
    const raised = await platform.admin.call('PUT', address + '/spending-cap', {
      unit: 'tokens',
      amount: 9000,
    });
    expect(raised).toMatchObject({ status: 409, body: { code: 'project_budget' } });
    expect((await readExperiment(platform.admin, address)).state).toBe('paused');
    expect((await readEvents(address)).some((event) => event.type === 'resumed')).toBe(false);
  } finally {
    await platform.admin.call('POST', address + '/cancel');
    await platform.admin.call('PUT', budget, { amountUsd: null });
  }
});

test('agent calls reach the project budget during a run and the stream follows a raise', async () => {
  const { project, admin } = platform;
  const url = '/api/projects/' + project + '/budget';
  const set = (amountUsd: number | null) => admin.call('PUT', url, { amountUsd });
  const read = async () => projectBudgetSchema.parse((await admin.call('GET', url)).body);
  const before = await read();
  await set(before.spentUsd + 0.2);
  try {
    const address = await start({ main: ['Priced calls'], execution: { concurrentTrials: 1 } });
    const stream = admin.follow(address + '/progress/stream');
    try {
      const paused = (await follow(address)).at(-1);
      expect(paused?.pause?.reason).toBe('project_budget');
      await waitForCounts(address, ({ running }) => running === 0);
      expect(paused?.lock?.trials.waiting).toBe(1);
      const now = await read();
      expect(now.leftUsd).toBe(0);
      const agent = (b: typeof now) =>
        b.byPurpose.find((p) => p.purpose === 'agent')?.spentUsd ?? 0;
      expect(agent(now) - agent(before)).toBeCloseTo(0.3);
      const data = experimentProgressSchema.parse((await stream.next()).value?.data);
      expect(data).toMatchObject({
        state: 'paused',
        spendUsd: 0.3,
        counts: { waiting: 1, finished: 1 },
      });
      await set(now.spentUsd + 1);
      for await (const event of stream) {
        expect(JSON.stringify(event.data)).not.toMatch(/passRate|passed|failed/);
        if (experimentProgressSchema.parse(event.data).state === 'completed') break;
      }
      expect(await stateInList(address)).toBe('completed');
    } finally {
      await stream.return(undefined);
    }
  } finally {
    await set(null);
  }
});
