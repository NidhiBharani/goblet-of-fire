import { makeDraft, readExperiment } from './experiment-drafts.js';
import { versionsToRun } from './platform.js';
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
  const base = '/api/projects/' + project;
  const agentId = z
    .array(z.object({ agent: z.object({ id: z.string() }) }))
    .parse((await admin.call('GET', base + '/tasks')).body)[0]?.agent.id;
  const name = 'Judged total';
  const { taskId } = z
    .object({ taskId: z.string() })
    .parse(
      (
        await admin.call('POST', base + '/tasks', {
          key: 'MARK-1',
          name,
          agentId,
          tags: { focus: 'Totals', measures: 'control' },
          reviewMode: 'none',
        })
      ).body,
    );
  const task = base + '/tasks/' + taskId;
  const content = {
    sessions: [{ prompt: 'Compute 40 + 2. [canned-model: judge-total]' }],
    criteria: [{ id: 'sum', text: 'Gives 42' }],
    answer: { finalAnswer: '42', goodReplies: ['42'], badReplies: ['41'] },
  };
  async function save(input: unknown, basedOnVersionId: string | null) {
    await admin.call('PUT', task + '/draft', input);
    const saved = await admin.call('POST', task + '/versions', {
      note: 'Scoring',
      basedOnVersionId,
    });
    return z.object({ versionId: z.string() }).parse(saved.body).versionId;
  }
  async function validate(version: string) {
    const path = base + '/task-versions/' + version + '/validation';
    await admin.call('POST', path);
    return waitFor(
      path,
      (v) => z.object({ state: z.enum(['passed', 'failed']) }).safeParse(v).success,
    );
  }
  const first = await save({ ...content, answer: { finalAnswer: '42' } }, null);
  expect(await validate(first)).toMatchObject({ state: 'failed' });
  expect((await admin.call('POST', base + '/task-versions/' + first + '/ready')).status).toBe(409);
  await admin.call('POST', task + '/draft', { fromVersionId: first });
  await admin.call('PUT', task + '/draft', content);
  const tries = base + '/rubric-tries';
  expect((await admin.call('POST', tries, { taskId, reply: '42' })).body).toMatchObject({
    judgeCalibrated: false,
    rubric: { passed: true },
  });
  const versionId = await save(content, first);
  expect((await admin.call('POST', tries, { versionId, reply: '41' })).body).toMatchObject({
    rubric: { passed: false },
  });
  expect(await validate(versionId)).toMatchObject({
    state: 'passed',
    judgeCalibrated: false,
    checks: [
      { name: 'reference_solution' },
      { name: 'untouched_workspace' },
      { name: 'good_replies' },
      { name: 'bad_replies' },
    ],
  });
  expect((await admin.call('POST', base + '/task-versions/' + versionId + '/ready')).status).toBe(
    201,
  );
  expect(
    (
      await admin.call('POST', base + '/task-sets/' + project + '/versions', {
        note: 'Include rubric',
      })
    ).status,
  ).toBe(201);
  expect(
    (await admin.call('POST', base + '/trials', await versionsToRun(admin, project, name))).body,
  ).toMatchObject({ message: expect.stringContaining('calibrated') });
  const plan = { main: [name, 'Order total'], analysis: { rubricPassMark: 70 } };
  const address = await makeDraft(admin, project, plan);
  expect((await admin.call('POST', address + '/start', {})).status).toBe(409);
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

  const review = (await readExperiment(admin, address)).review;
  expect(review.readiness.some((r) => r.state === 'warning' && r.text.includes('family'))).toBe(
    true,
  );
  expect((await admin.call('POST', address + '/start', {})).status).toBe(202);
  expect((await readExperiment(admin, address)).plan.analysis).toMatchObject({
    rubricPassMark: 70,
    judgeModelEntryId: id,
  });
  const trial = await platform.runTrial(name, 'House config');
  expect(trial).toMatchObject({
    result: 'passed',
    realModel: 'qwen4-max',
    judgeModelEntryId: id,
    grade: { rubric_result: { score: 100 } },
  });
  const worked = await waitFor(
    address + '/results',
    (v) => z.object({ state: z.literal('worked out') }).safeParse(v).success,
  );
  expect(worked).toMatchObject({
    limitations: expect.arrayContaining([
      expect.stringContaining('family'),
      expect.stringContaining('80%'),
    ]),
  });
  await admin.call('POST', task + '/draft', { fromVersionId: versionId });
  await admin.call('PUT', task + '/draft', {
    ...content,
    sessions: [{ prompt: '[canned-model: changed-judge]' }],
  });
  await admin.call('POST', tries, { taskId, reply: '42' });
  expect((await admin.call('GET', path)).body).toMatchObject({ eligible: false });
  expect(
    (await admin.call('POST', address + '/score-versions', { reason: 'Changed judge' })).status,
  ).toBe(409);
});
