import { setTimeout } from 'node:timers/promises';
import { beforeAll, afterAll, expect, test } from 'vitest';
import { z } from 'zod';
import { makeDraft } from './experiment-drafts.js';
import { WholePlatform } from './whole-platform.js';
import type { Visitor } from './platform.js';
let platform: WholePlatform, admin: Visitor, base: string, agentId: string;
const id = z.object({ id: z.string() });
beforeAll(async () => {
  platform = await WholePlatform.start();
  admin = platform.admin;
  base = '/api/projects/' + platform.project;
  agentId =
    z.array(z.object({ agent: id })).parse((await admin.call('GET', base + '/tasks')).body)[0]
      ?.agent.id ?? '';
});
afterAll(async () => {
  await platform.stop();
});
async function wait(path: string, state: string) {
  for (let i = 0; i < 180; i++) {
    const { body } = await admin.call('GET', path);
    if (z.object({ state: z.literal(state) }).safeParse(body).success) return body;
    await setTimeout(500);
  }
  throw new Error(path + ' did not reach ' + state);
}
const content = {
  sessions: [{ prompt: 'Give 42' }],
  answer: { finalAnswer: '42' },
  checks: [{ name: 'Give 42', type: 'final_answer_equals', expected: '42' }],
};
async function save(task: string, input: object, basedOnVersionId: string | null = null) {
  await admin.call('PUT', task + '/draft', input);
  const saved = await admin.call('POST', task + '/versions', { note: 'Review', basedOnVersionId });
  const { versionId } = z.object({ versionId: z.string() }).parse(saved.body);
  return { versionId, version: base + '/task-versions/' + versionId };
}
async function create(key: string, reviewMode?: string, input: object = content) {
  const { taskId } = z
    .object({ taskId: z.string() })
    .parse(
      (
        await admin.call('POST', base + '/tasks', {
          key,
          name: key,
          agentId,
          tags: { focus: 'Totals', measures: 'control' },
          reviewMode,
        })
      ).body,
    );
  const task = base + '/tasks/' + taskId;
  return { task, taskId, ...(await save(task, input)) };
}
async function validate(version: string) {
  await admin.call('POST', version + '/validation');
  await wait(version + '/validation', 'passed');
}
async function policy(incompleteReview: string) {
  expect(
    (
      await admin.call('PUT', base + '/review-policy', {
        startingMode: 'human_only',
        incompleteReview,
      })
    ).status,
  ).toBe(200);
}
async function reviewerFor(task: string) {
  return z
    .object({ reviewers: z.array(id) })
    .parse((await admin.call('GET', task + '/reviewers')).body).reviewers[0]?.id;
}
test('project defaults, mode changes and lock-time policy stay visible after a policy change', async () => {
  expect((await admin.call('GET', base + '/review-policy')).body).toEqual({
    startingMode: 'ai_and_human',
    incompleteReview: 'block',
  });
  await policy('record');
  const { task, version, versionId } = await create('POLICY');
  expect((await admin.call('GET', version)).body).toMatchObject({ reviewMode: 'human_only' });
  for (const reviewMode of ['none', 'human_only'])
    expect((await admin.call('PATCH', task, { reviewMode })).status).toBe(200);
  await validate(version);
  expect(
    (await admin.call('POST', version + '/reviews', { reviewerId: await reviewerFor(task) }))
      .status,
  ).toBe(201);
  expect((await admin.call('PATCH', task, { reviewMode: 'none' })).status).toBe(409);
  expect(
    (
      await admin.call('POST', base + '/task-sets/' + platform.project + '/versions', {
        note: 'Publish unfinished',
      })
    ).status,
  ).toBe(201);
  for (const mode of ['record', 'warn']) {
    const path = await makeDraft(admin, platform.project, { main: ['POLICY', 'Order total'] });
    await policy('block');
    expect((await admin.call('POST', path + '/start', {})).status).toBe(409);
    await policy(mode);
    expect((await admin.call('POST', path + '/start', {})).status).toBe(202);
    await policy('block');
    const result = await wait(path + '/results', 'worked out');
    expect(result).toMatchObject({ incompleteReviewIds: [versionId] });
    const parsed = z
      .object({
        limitations: z.array(z.string()),
        reviews: z.array(
          z.object({ taskVersionId: z.string(), review: z.object({ label: z.string() }) }),
        ),
      })
      .parse(result);
    expect(parsed.reviews.find((t) => t.taskVersionId === versionId)?.review.label).toBe(
      'review not finished',
    );
    expect(parsed.limitations.some((s) => s.includes('review not finished'))).toBe(mode === 'warn');
  }
});
