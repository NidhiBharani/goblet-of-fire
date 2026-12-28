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
