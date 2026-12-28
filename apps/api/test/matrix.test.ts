import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { admin, make, read, sample } from './project-fixture.js';

async function draft() {
  const address = sample + '/experiments';
  const { id } = z.object({ id: z.guid() }).parse(await make(address, { name: 'Vary a setting' }));
  return address + '/' + id;
}

test('a preview explains every unavailable combination without changing the draft', async () => {
  const address = await draft();
  const before = await read(address);
  const request = {
    modelConfigVersionIds: [randomUUID()],
    harnessConfigVersionIds: [randomUUID()],
    settings: { stepBudget: [1, 0] },
  };
  const preview = await make(address + '/matrix/preview', request);
  expect(preview).toMatchObject({
    matrix: {
      request,
      baseline: null,
      cells: [
        { reason: expect.any(String), configVersionId: null },
        { reason: expect.stringMatching(/step budget/i), configVersionId: null },
      ],
    },
    trials: 0,
    runs: 0,
    plannedComparisons: 0,
  });
  expect((await admin.call('POST', address + '/matrix', request)).status).toBe(400);
  expect(await read(address)).toEqual(before);
});

import { modelSchema } from '../src/models/models.schema.js';
import { named } from './project-fixture.js';
import { readExperiment } from './experiment-drafts.js';

async function choices() {
  const [entry] = modelSchema.array().parse(await read('/api/model-entries'));
  const build = named
    .array()
    .parse(await read('/api/harness-builds'))
    .find((b) => b.name === 'hermes');
  if (!entry || !build) throw new Error('Missing sample model or harness');
  const saved = z.object({ versionId: z.guid() });
  const reason = 'Compare settings';
  const model = saved.parse(
    await make(sample + '/model-configs', {
      name: 'Brief ' + randomUUID(),
      modelEntryVersionId: entry.currentVersion.id,
      reason,
    }),
  );
  const harness = saved.parse(
    await make(sample + '/harness-configs', {
      name: 'Shop ' + randomUUID(),
      harnessBuildId: build.id,
      reason,
    }),
  );
  return {
    modelEntryId: entry.id,
    request: {
      modelConfigVersionIds: [model.versionId],
      harnessConfigVersionIds: [harness.versionId],
    },
  };
}

test('the review distinguishes runs where only the instructions changed', async () => {
  const address = await draft();
  const { request } = await choices();
  await make(address + '/matrix', {
    ...request,
    settings: { instructions: ['Check stock', 'Ask a manager'] },
  });
  const { review } = await readExperiment(admin, address);
  expect(review.comparisons).toMatchObject([
    { finding: 'one difference', differences: ['instructions'] },
  ]);
});

import { makeDraft } from './experiment-drafts.js';
import { matrixAnswerSchema } from '../src/experiments/matrix.schema.js';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';

test('a selected baseline and all step comparisons share three runs with two trials each', async () => {
  const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
    main: ['Order total'],
    compared: [],
    trialsPerTask: { main: 2, other: 1 },
  });
  const { request, modelEntryId } = await choices();
  const { plan, name } = await readExperiment(admin, address);
  const prices = { [modelEntryId]: { inputUsdPerMillion: 1, outputUsdPerMillion: 5 } };
  expect((await admin.call('PUT', address, { name, plan: { ...plan, prices } })).status).toBe(200);
  const options = { ...request, settings: { stepBudget: [10, 20, 30, 40, 30, 0] } };
  const path = address + '/matrix';
  const preview = matrixAnswerSchema.parse(await make(path + '/preview', options));
  expect(preview).toMatchObject({ trials: 8, runs: 4, plannedComparisons: 3 });
  const [a, b, c, d, alias, invalid] = preview.matrix.cells;
  if (!a || !b || !c || !d || !alias || !invalid) throw new Error('Missing comparison choices');
  const picked = {
    ...options,
    selected: [a.key, b.key, c.key, alias.key],
    baseline: b.key,
    compareBy: ['stepBudget'],
  };
  const check = matrixAnswerSchema.parse(await make(path + '/preview', picked));
  expect(check).toMatchObject({ trials: 6, runs: 3, plannedComparisons: 3 });
  expect(check.estimate.costUsd).toBeCloseTo(0.6);
  const applied = matrixAnswerSchema.parse(await make(path, picked));
  const [first, baseline, third, leftOut, shared, impossible] = applied.matrix.cells;
  expect(shared).toMatchObject({ equivalentTo: c.key, configVersionId: third?.configVersionId });
  expect(leftOut).toMatchObject({ selected: false, reason: null, configVersionId: null });
  expect(impossible).toMatchObject({ selected: false, configVersionId: null });
  expect(impossible?.reason).toMatch(/step budget/i);
  const draft = await readExperiment(admin, address);
  expect(draft.plan.matrix).toEqual(applied.matrix);
  expect(draft.plan.baselineId).toBe(baseline?.configVersionId);
  expect(draft.plan.comparisons).toEqual([
    { referenceId: first?.configVersionId, configVersionId: third?.configVersionId },
  ]);
  expect(draft.review).toMatchObject({ ready: true, configCount: 3, trialCount: 6 });
  expect(draft.estimate).toEqual(applied.estimate);
  const start = await make(address + '/start', {});
  expect(start).toMatchObject({
    state: 'running',
    lock: { plannedComparisons: 3, trials: { waiting: 6 } },
    estimate: applied.estimate,
  });
  const trials = experimentTrialsSchema.parse(await read(address + '/trials'));
  expect(trials).toHaveLength(6);
  for (const cell of [first, baseline, third]) {
    const run = trials.filter((t) => t.configVersionId === cell?.configVersionId);
    expect(run.map((t) => t.taskVersionId)).toEqual([
      plan.tasks[0]?.taskVersionId,
      plan.tasks[0]?.taskVersionId,
    ]);
    expect(run.map((t) => t.index).sort()).toEqual([1, 2]);
  }
});
