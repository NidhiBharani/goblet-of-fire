import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { WholePlatform } from './whole-platform.js';

let platform: WholePlatform;
beforeAll(async () => {
  platform = await WholePlatform.start();
});
afterAll(async () => {
  await platform.stop();
});

async function waitFor(path: string, ready: (value: unknown) => boolean) {
  for (let n = 0; n < 240; n++) {
    const { body } = await platform.admin.call('GET', path);
    if (ready(body)) return body;
    await setTimeout(500);
  }
  throw new Error('Still waiting for ' + path);
}

test('only people label the calibration set, and only an eligible real model scores trials', async () => {
  const { admin, engineer, project } = platform;
  const judges = z
    .array(z.object({ modelEntryId: z.string(), name: z.string() }))
    .parse((await admin.call('GET', '/api/judges')).body);
  const id = judges.find((m) => m.name === 'qwen4-max')?.modelEntryId ?? '';
  const path = '/api/judges/' + id;
  expect(
    (await admin.call('PUT', '/api/model-assignments/judge', { modelEntryId: id })).status,
  ).toBe(200);
  const collection = '/api/calibration-replies';
  const examples = z
    .array(
      z.object({
        number: z.number(),
        knownBad: z.boolean(),
        criteria: z.array(z.unknown()).length(5),
        labels: z.null(),
      }),
    )
    .length(30)
    .parse((await admin.call('GET', collection)).body);
  expect(examples.filter((r) => r.knownBad)).toHaveLength(10);
  const labels = Array.from({ length: 5 }, (_, i) => ({
    id: String(i + 1),
    met: false,
    note: 'Test mark',
  }));
  expect((await engineer.call('PUT', collection + '/1/labels', labels)).status).toBe(403);
  for (const r of examples) {
    if (r.number === 30) {
      expect((await admin.call('POST', path + '/calibrations')).status).toBe(409);
      const saved = z
        .array(z.object({ labels: z.unknown() }))
        .parse((await admin.call('GET', collection)).body);
      expect(saved[0]?.labels).toEqual(labels);
      expect(saved[29]?.labels).toBeNull();
    }
    expect(
      (await admin.call('PUT', collection + '/' + String(r.number) + '/labels', labels)).status,
    ).toBe(200);
  }
  expect((await admin.call('POST', path + '/calibrations/estimate')).body).toMatchObject({
    calls: 30,
    costUsd: null,
  });
  expect((await admin.call('POST', path + '/calibrations')).status).toBe(201);
  const done = await waitFor(
    path,
    (v) => z.object({ eligible: z.literal(true) }).safeParse(v).success,
  );
  expect(done).toMatchObject({
    calibrations: [
      {
        completed: 30,
        costUsd: expect.closeTo(0.3),
        figures: { agreed: 150, bad_failed: 10, eligible: true },
      },
    ],
  });
});
