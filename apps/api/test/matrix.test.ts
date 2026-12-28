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
