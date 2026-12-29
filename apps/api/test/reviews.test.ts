import { savedPair } from './platform.js';
import { containsRow } from './contains-row.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { setTimeout } from 'node:timers/promises';
import { beforeAll, afterAll, expect, test } from 'vitest';
import { z } from 'zod';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { WholePlatform } from './whole-platform.js';
import type { Visitor } from './platform.js';
let platform: WholePlatform, admin: Visitor, base: string;
const id = z.object({ id: z.string() });
beforeAll(async () => {
  platform = await WholePlatform.start();
  admin = platform.admin;
  base = '/api/projects/' + platform.project;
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
const instruction = {
  prompt: 'Give 42',
  answer: { finalAnswer: '42' },
  checks: [{ name: 'Give 42', type: 'final_answer_equals', expected: '42' }],
};
const content = { steps: [instruction] };
async function save(task: string, input: object, basedOnVersionId: string | null = null) {
  await admin.call('PUT', task + '/draft', input);
  const saved = await admin.call('POST', task + '/versions', { note: 'Review', basedOnVersionId });
  const { versionId } = z.object({ versionId: z.string() }).parse(saved.body);
  return { versionId, version: base + '/task-versions/' + versionId };
}
async function create(key: string, reviewMode?: string, input: object = content) {
  const { taskId } = z.object({ taskId: z.string() }).parse(
    (
      await admin.call('POST', base + '/tasks', {
        key,
        name: key,
        taskSetId: platform.project,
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
    expect((await readExperiment(admin, path)).savedChecks).toEqual([
      { state: 'missing', text: 'Task review not finished for POLICY.' },
    ]);
    expect((await admin.call('POST', path + '/start', {})).status).toBe(409);
    await policy(mode);
    expect((await readExperiment(admin, path)).savedChecks).toEqual([
      {
        state: 'warning',
        text:
          mode === 'warn'
            ? 'Task review not finished for POLICY.'
            : '1 task set to no review, 1 not finished',
      },
    ]);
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
async function send(version: string, reviewerId?: string) {
  const response = await admin.call('POST', version + '/reviews', { reviewerId });
  expect(response.status).toBe(201);
  return base + '/reviews/' + id.parse(response.body).id;
}
const keep = { decision: 'keep' };
const change = {
  decision: 'change',
  reason: 'Specify units',
  suggestion: { part: 'question', old: 'Give 42', new: 'Give 42 dollars' },
};
async function approve(person: Visitor, path: string) {
  for (const check of ['prompt', 'scoring', 'alignment'])
    expect((await person.call('PUT', path + '/answers/' + check, keep)).status).toBe(200);
  return person.call('POST', path + '/finish');
}
test('human review excludes the saver, requires answers, carries only unaffected checks and never calls AI', async () => {
  const { task, version, versionId } = await create('HUMAN', 'human_only');
  const reviewerId = await reviewerFor(task);
  await admin.call('PUT', base + '/people/' + (reviewerId ?? ''), { roles: [] });
  expect((await admin.call('GET', task + '/reviewers')).body).toMatchObject({
    reviewers: [],
    message: 'Ask an admin to add another reviewer.',
  });
  await admin.call('PUT', base + '/people/' + (reviewerId ?? ''), { roles: ['reviewer'] });
  expect((await admin.call('POST', version + '/reviews', { reviewerId })).status).toBe(409);
  await validate(version);
  const { authorId } = z
    .object({ authorId: z.string() })
    .parse((await admin.call('GET', version)).body);
  expect((await admin.call('POST', version + '/reviews', { reviewerId: authorId })).status).toBe(
    409,
  );
  const reviewer = await platform.reviewer();
  const path = await send(version, reviewerId);
  const expectedPendingactions: unknown = expect.arrayContaining([
    expect.objectContaining({ kind: 'task_review', openAt: path.slice(4) }),
  ]);
  expect((await admin.call('GET', base + '/dashboard')).body).toMatchObject({
    pendingActions: expectedPendingactions,
  });
  const mine = z.array(id).parse((await reviewer.call('GET', base + '/reviews')).body);
  expect(mine.some((r) => path.endsWith(r.id))).toBe(true);
  expect((await reviewer.call('GET', path)).body).toMatchObject({
    state: 'open',
    ai: null,
    aiCalls: 0,
    links: [{ words: 'Give 42' }],
    findings: [],
    task: {
      steps: [{ prompt: 'Give 42', answer: { finalAnswer: '42' }, checks: [{ name: 'Give 42' }] }],
    },
  });
  expect((await platform.engineer.call('GET', path)).body).not.toHaveProperty('task');
  expect((await reviewer.call('POST', path + '/finish')).body).toMatchObject({
    undecided: ['prompt', 'scoring', 'alignment'],
  });
  expect(
    (await reviewer.call('PUT', path + '/answers/prompt', { decision: 'change' })).status,
  ).toBe(400);
  expect(
    (await reviewer.call('POST', base + '/rubric-tries', { versionId, reply: '42' })).status,
  ).toBe(403);
  expect((await approve(reviewer, path)).body).toMatchObject({
    outcome: 'accepted',
    review: { label: 'approved by Reviewer' },
  });
  await policy('record');
  expect((await admin.call('POST', version + '/reviews', { reviewerId })).status).toBe(409);
  expect(
    (
      await admin.call('POST', base + '/task-sets/' + platform.project + '/versions', {
        note: 'Published once',
      })
    ).status,
  ).toBe(201);
  for (let i = 0; i < 2; i++) {
    const experiment = await makeDraft(admin, platform.project, { main: ['HUMAN', 'Order total'] });
    expect((await admin.call('POST', experiment + '/start', {})).status).toBe(202);
    await wait(experiment + '/results', 'worked out');
    const tasks = z
      .array(z.object({ taskVersionId: z.string(), review: z.object({ label: z.string() }) }))
      .parse((await admin.call('GET', experiment + '/results/tasks')).body);
    expect(tasks.find((t) => t.taskVersionId === versionId)?.review.label).toBe(
      'approved by Reviewer',
    );
  }
  const next = await save(task, { ...content, reasoning: 'Use dollars' }, versionId);
  await validate(next.version);
  const second = await send(next.version, reviewerId);
  expect((await reviewer.call('GET', second)).body).toMatchObject({
    previousNumber: 1,
    changes: [{ part: 'reasoning', old: { reasoning: '' }, new: { reasoning: 'Use dollars' } }],
    answers: [
      { check: 'prompt', fromVersion: 1 },
      { check: 'alignment', fromVersion: 1 },
    ],
    undecided: ['scoring'],
  });
  expect((await admin.call('GET', next.version)).body).toMatchObject({ inUseVersionId: versionId });
  const preview = async () => {
    const response = await admin.call('GET', base + '/task-sets/' + platform.project + '/changes');
    return z
      .object({ taskVersionIds: z.array(z.guid()), incompleteReviewIds: z.array(z.guid()) })
      .parse(response.body);
  };
  expect((await preview()).incompleteReviewIds).toContain(next.versionId);
  await policy('block');
  const blocked = await preview();
  expect(blocked.taskVersionIds).toContain(versionId);
  expect(blocked.taskVersionIds).not.toContain(next.versionId);
  await policy('record');
  await reviewer.call('PUT', second + '/answers/scoring', keep);
  expect((await reviewer.call('POST', second + '/finish')).body).toMatchObject({
    outcome: 'accepted',
  });
  expect((await admin.call('GET', '/api/activity?action=task_accepted')).body).toMatchObject({
    entries: containsRow({ action: 'task_accepted', accountId: reviewerId }),
  });
  expect((await admin.call('GET', version)).body).toMatchObject({
    state: 'replaced',
    review: { label: 'approved by Reviewer' },
    inUseVersionId: next.versionId,
  });
});
test('withdrawal, decline, reassignment, email and a requested change with discussion', async () => {
  const reviewer = await platform.reviewer();
  const { task, version } = await create('REASSIGN', 'human_only');
  await validate(version);
  const reviewerId = await reviewerFor(task);
  const first = await send(version, reviewerId);
  await admin.call('POST', first + '/withdraw');
  expect(
    JSON.stringify((await reviewer.call('PUT', first + '/answers/prompt', keep)).body),
  ).toContain('withdrawn');
  const path = await send(version, reviewerId);
  await reviewer.call('PUT', path + '/answers/prompt', keep);
  expect((await reviewer.call('POST', path + '/decline', { reason: ' ' })).status).toBe(400);
  expect((await reviewer.call('POST', path + '/decline', { reason: 'Away' })).body).toMatchObject({
    state: 'declined',
  });
  const accounts = z
    .array(id.extend({ email: z.string() }))
    .parse((await admin.call('GET', '/api/accounts')).body);
  const other = accounts.find((p) => p.email === 'engineer@test.example')?.id ?? '';
  await admin.call('PUT', base + '/people/' + other, { roles: ['engineer', 'reviewer'] });
  const changed = (await admin.call('PUT', path + '/reviewer', { reviewerId: other })).body;
  const times = z
    .object({ assignedAt: z.iso.datetime(), reassignedAt: z.iso.datetime() })
    .parse(changed);
  expect(times.assignedAt).toBe(times.reassignedAt);
  expect(changed).toMatchObject({
    answers: [],
    state: 'open',
  });
  expect((await reviewer.call('POST', path + '/finish')).status).toBe(403);
  expect(
    (await platform.engineer.call('POST', path + '/findings', { ...change, check: 'prompt' }))
      .status,
  ).toBe(201);
  expect((await approve(platform.engineer, path)).body).toMatchObject({
    outcome: 'changes_requested',
    findings: [{ ...change, source: 'reviewer' }],
  });
  expect(
    (await admin.call('POST', path + '/messages', { message: 'Which currency?' })).body,
  ).toMatchObject({ messages: [{ message: 'Which currency?' }] });
  const mail = z
    .array(z.object({ kind: z.string(), to: z.string() }))
    .parse((await admin.call('GET', '/api/emails')).body);
  expect(
    mail.filter((m) => m.kind === 'review_request' && m.to === 'reviewer@test.example').length,
  ).toBeGreaterThanOrEqual(3);
  expect(mail.some((m) => m.kind === 'review_request' && m.to === 'engineer@test.example')).toBe(
    true,
  );
  expect(mail.some((m) => m.kind === 'review_outcome')).toBe(true);
  await admin.call('PUT', base + '/people/' + other, { roles: ['engineer'] });
});
test('checks that never fail and unverifiable file links are findings alongside unscored requests', async () => {
  const { task, version } = await create('LINKS', 'human_only', {
    steps: [
      {
        ...instruction,
        prompt: 'Use policy.md and provide a date',
        files: [{ path: 'policy.md', content: 'Give 42' }],
        checks: [
          ...instruction.checks,
          { name: 'Policy exists', type: 'file_exists', path: 'policy.md' },
        ],
      },
    ],
  });
  await validate(version);
  const result = await admin.call('POST', version + '/reviews', {
    reviewerId: await reviewerFor(task),
    evidence: {
      links: [
        { id: 'Give 42', kind: 'check', file: 'policy.md', words: 'Give 42' },
        { id: 'Policy exists', kind: 'check', file: 'policy.md', words: 'Invented' },
      ],
      requests: [{ words: 'provide a date' }],
    },
  });
  expect(result.body).toMatchObject({
    links: [{ file: 'policy.md', words: 'Give 42' }],
    findings: [
      { check: 'scoring', reason: 'Policy exists has never failed in validation or a trial.' },
      { check: 'alignment' },
      { check: 'alignment', reason: 'No grader scores “provide a date”.' },
    ],
  });
  // The reviewer links what the platform could not, and keeps what was already decided.
  const path = base + '/reviews/' + id.parse(result.body).id;
  const reviewer = await platform.reviewer();
  const { findings } = z
    .object({ findings: z.array(id.extend({ reason: z.string() })) })
    .parse(result.body);
  const unscored = findings.find((f) => f.reason.startsWith('No grader scores'))?.id ?? '';
  await reviewer.call('PUT', path + '/findings/' + unscored, keep);
  const link = { id: 'Policy exists', kind: 'check', words: 'Use policy.md' };
  expect((await admin.call('POST', path + '/links', link)).status).toBe(403);
  expect(
    (await reviewer.call('POST', path + '/links', { ...link, words: 'Read policy.md' })).body,
  ).toMatchObject({ message: 'These words are not in the prompt. Copy them exactly.' });
  expect((await reviewer.call('POST', path + '/links', link)).body).toMatchObject({
    links: [{ file: 'policy.md' }, { file: null, words: 'Use policy.md' }],
    findings: [{ check: 'scoring' }, { id: unscored, decision: 'keep' }],
  });
  const linked = await reviewer.call('POST', path + '/links', { ...link, words: 'provide a date' });
  expect(z.object({ findings: z.array(id) }).parse(linked.body).findings).toHaveLength(1);
});
async function assignModel() {
  const judges = z
    .array(z.object({ modelEntryId: z.string(), name: z.string() }))
    .parse((await admin.call('GET', '/api/judges')).body);
  const modelEntryId = judges.find((j) => j.name === 'mistral-5-nano')?.modelEntryId;
  expect(
    (
      await admin.call('PUT', '/api/model-assignments/judge', {
        modelEntryId,
        reason: 'Review tasks',
      })
    ).status,
  ).toBe(200);
}
async function scripted(key: string, script: string, mode = 'ai_only') {
  const created = await create(key, mode, {
    ...content,
    steps: [{ ...instruction, prompt: 'Give 42 [canned-model: review-' + script + ']' }],
  });
  await validate(created.version);
  return created;
}
test('AI links repeated check names to the right step or task', async () => {
  await assignModel();
  const totals = {
    answer: { finalAnswer: '42' },
    checks: [{ name: 'Invoice total', type: 'final_answer_equals', expected: '42' }],
  };
  const { version } = await create('REPEATED-CHECKS', 'ai_only', {
    ...totals,
    steps: [
      { ...totals, prompt: 'Give the total' },
      { ...totals, prompt: 'Repeat the total' },
    ],
  });
  await validate(version);
  expect(await wait(await send(version), 'finished')).toMatchObject({
    outcome: 'accepted',
    links: [
      { kind: 'check', id: 'Step 1 / Invoice total', words: 'Give the total' },
      { kind: 'check', id: 'Step 2 / Invoice total', words: 'Repeat the total' },
      { kind: 'check', id: 'Task / Invoice total', words: 'Repeat the total' },
    ],
    findings: [],
  });
});
test('AI accepts a clean version, a failed review accepts nothing and can restart', async () => {
  await assignModel();
  const clean = await scripted('CLEAN', 'clear');
  await admin.call('PUT', base + '/budget', { amountUsd: 0 });
  try {
    expect((await admin.call('POST', clean.version + '/reviews', {})).status).toBe(409);
  } finally {
    await admin.call('PUT', base + '/budget', { amountUsd: null });
  }
  expect(await wait(await send(clean.version), 'finished')).toMatchObject({
    outcome: 'accepted',
    review: { label: 'checked by AI' },
    ai: { model: 'mistral-5-nano', costUsd: 0.01, judgeCalibrated: false },
  });
  const budget = projectBudgetSchema.parse((await admin.call('GET', base + '/budget')).body);
  expect(budget.byPurpose.find((p) => p.purpose === 'ai_review')?.spentUsd).toBeGreaterThanOrEqual(
    0.01,
  );
  const retry = await scripted('RETRY', 'retry');
  expect(await wait(await send(retry.version), 'ai_failed')).toMatchObject({
    outcome: null,
    ai: {
      failure: 'The model did not answer in the form a review needs. Trying again may help.',
    },
  });
  expect((await admin.call('GET', retry.version)).body).toMatchObject({
    inUseVersionId: null,
    state: 'in_review',
    review: { label: 'AI review failed' },
  });
  expect(await wait(await send(retry.version), 'finished')).toMatchObject({ outcome: 'accepted' });
});
const firstFinding = (body: unknown) =>
  z.object({ findings: z.array(id) }).parse(body).findings[0]?.id ?? '';
test('AI suggestions edit only a private draft and dismissal reasons follow accepted versions into trials', async () => {
  await assignModel();
  const { version, task } = await scripted('DISMISS', 'problem');
  const path = await send(version);
  const review = await wait(path, 'finished');
  expect(review).toMatchObject({
    outcome: 'changes_requested',
    findings: [
      { source: 'ai', check: 'prompt', reason: change.reason, suggestion: change.suggestion },
    ],
  });
  const finding = path + '/findings/' + firstFinding(review);
  expect((await admin.call('POST', finding + '/apply')).status).toBe(201);
  expect(JSON.stringify((await admin.call('GET', task + '/draft')).body)).toContain(
    'Give 42 dollars',
  );
  expect(JSON.stringify((await admin.call('GET', version)).body)).not.toContain('Give 42 dollars');
  expect((await admin.call('POST', finding + '/dismiss', { reason: ' ' })).status).toBe(400);
  const reason = 'No currency requested';
  expect((await admin.call('POST', finding + '/dismiss', { reason })).body).toMatchObject({
    outcome: 'accepted',
  });
  const expected = {
    label: 'checked by AI, 1 issue dismissed by the author',
    dismissed: [{ reason, finding: 'Specify units' }],
  };
  expect((await admin.call('GET', version)).body).toMatchObject({ review: expected });
  expect((await platform.runTrial('DISMISS', 'House config')).review).toMatchObject(expected);
});
test('AI plus human leaves each finding for the reviewer', async () => {
  await assignModel();
  const { version, task, versionId } = await scripted('BOTH', 'problem', 'ai_and_human');
  const path = await send(version, await reviewerFor(task));
  const review = await wait(path, 'open');
  const reviewer = await platform.reviewer();
  const finding = firstFinding(review);
  const blocked = await approve(reviewer, path);
  expect(blocked.status).toBe(409);
  expect(JSON.stringify(blocked.body)).toContain(finding);
  await reviewer.call('PUT', path + '/findings/' + finding, keep);
  expect((await reviewer.call('POST', path + '/finish')).body).toMatchObject({
    review: { label: 'checked by AI, approved by Reviewer' },
  });
  const next = await save(
    task,
    {
      ...content,
      steps: [{ ...instruction, prompt: 'Give 42 [canned-model: review-problem]' }],
      reasoning: 'Use the new total',
    },
    versionId,
  );
  await validate(next.version);
  const again = await send(next.version, await reviewerFor(task));
  expect(await wait(again, 'open')).toMatchObject({
    findings: [{ reason: 'Specify units', decision: 'keep' }],
  });
  expect((await reviewer.call('POST', again + '/finish')).body).toMatchObject({
    undecided: ['scoring'],
  });
});
test('an author tests a step rubric without a task assessment', async () => {
  await assignModel();
  const { task, version, versionId } = await create('STEP-RUBRIC', 'none', {
    steps: [
      {
        prompt: 'Give 42 [canned-model: judge-total]',
        answer: { finalAnswer: '42', goodReplies: ['42'], badReplies: ['41'] },
        criteria: [{ id: 'sum', text: 'Give 42', passExample: '42', failExample: '41' }],
      },
      { ...instruction, prompt: 'Give 42 [canned-model: wrong-answer]', session: 2 },
    ],
  });
  const result = await admin.call('POST', base + '/rubric-tries', {
    versionId,
    step: 1,
    reply: '42',
  });
  expect(result.body).toMatchObject({ rubric: { passed: true } });
  await validate(version);
  const pilots = version + '/pilot-trials';
  const pair = await savedPair(admin, base);
  const { estimateId } = z
    .object({ estimateId: z.string() })
    .parse((await admin.call('POST', pilots + '/estimate', pair)).body);
  const [pilot] = z
    .array(id)
    .nonempty()
    .parse((await admin.call('POST', pilots, { ...pair, estimateId })).body);
  const trialId = pilot?.id ?? '';
  await platform.waitForEnd(trialId);
  const replies = task + '/test-replies';
  const first = replies + '?step=1';
  expect((await admin.call('GET', first)).body).toMatchObject({
    pilots: [{ id: trialId, reply: 'The total is 42.' }],
  });
  const collect = (step: number) =>
    admin.call('POST', replies, { step, replies: [{ trialId, good: true }] });
  expect((await collect(1)).body).toMatchObject({
    replies: [{ trialId, reply: 'The total is 42.' }],
  });
  expect((await collect(1)).status).toBe(400);
  expect((await collect(3)).status).toBe(400);
  expect((await admin.call('GET', replies + '?step=2')).body).toMatchObject({
    replies: [],
    pilots: [{ id: trialId, reply: 'The total is 41.' }],
  });
  expect((await admin.call('GET', replies)).body).toMatchObject({
    replies: [],
    pilots: [{ id: trialId, reply: 'The total is 41.' }],
  });
  const taskReply = await admin.call('POST', replies, { replies: [{ trialId, good: false }] });
  expect(taskReply.body).toMatchObject({ replies: [{ trialId, reply: 'The total is 41.' }] });
  const added = await admin.call('POST', replies, {
    step: 1,
    replies: ['42', '42 is right', 'Total 42', '41'].map((reply) => ({
      reply,
      good: reply !== '41',
    })),
  });
  const tests = version + '/rubric-tests';
  const ids = (body: unknown) =>
    z
      .object({ replies: z.array(id) })
      .parse(body)
      .replies.map((r) => r.id);
  const replyIds = [...ids(added.body).slice(1), ...ids(taskReply.body)];
  expect((await admin.call('POST', tests + '/estimate', { step: 1, replyIds })).status).toBe(400);
  expect((await admin.call('POST', tests + '/estimate', { step: 2 })).status).toBe(400);
  const estimate = z
    .object({ estimateId: z.string(), calls: z.literal(15) })
    .parse((await admin.call('POST', tests + '/estimate', { step: 1 })).body);
  expect(
    (await admin.call('POST', tests, { step: 1, estimateId: estimate.estimateId })).status,
  ).toBe(201);
  await expect
    .poll(async () => (await admin.call('GET', tests)).body, { timeout: 90000 })
    .toMatchObject([{ step: 1, state: 'completed' }]);
});
test('author tries a rubric, estimates and tests uploaded and pilot replies, and sends the findings for review', async () => {
  await assignModel();
  const rubric = {
    steps: [
      {
        ...instruction,
        prompt: 'Give 42 [canned-model: judge-total]',
        checks: [{ name: '42', type: 'final_answer_equals', expected: '42' }],
      },
    ],
    answer: { finalAnswer: '42', goodReplies: ['42'], badReplies: ['41'] },
    reasoning: '40 plus two',
    criteria: [
      {
        id: 'sum',
        text: 'Give 42',
        weight: 2,
        required: true,
        passExample: '42',
        failExample: '41',
      },
    ],
  };
  const { version, versionId, task } = await create('RUBRIC', 'human_only', rubric);
  expect((await admin.call('GET', version)).body).toMatchObject(rubric);
  expect(
    (await admin.call('POST', base + '/rubric-tries', { versionId, reply: '42' })).body,
  ).toMatchObject({ rubric: { passed: true, marks: [{ met: true, quote: '42' }] } });
  await validate(version);
  const replies = task + '/test-replies',
    tests = version + '/rubric-tests',
    pilots = version + '/pilot-trials';
  const add = async (items: object[]) =>
    (await admin.call('POST', replies, { replies: items })).body;
  const estimate = () => admin.call('POST', tests + '/estimate', {});
  await add(['42', '42 is right', '42 or 41', '42.0'].map((reply) => ({ reply, good: true })));
  expect((await estimate()).status).toBe(400);
  const pair = await savedPair(admin, base);
  const preview = z.object({ estimateId: z.string(), costUsd: z.number().nullable() });
  const pilot = preview.parse((await admin.call('POST', pilots + '/estimate', pair)).body);
  const started = z
    .array(id.extend({ pilot: z.literal(true) }))
    .parse((await admin.call('POST', pilots, { ...pair, estimateId: pilot.estimateId })).body);
  const trialId = started[0]?.id ?? '';
  expect(await platform.waitForEnd(trialId)).toMatchObject({
    pilot: true,
    config: pair,
    run: null,
    attempts: [{ output: { finalAnswer: 'The total is 42.' } }],
  });
  const saved = z.object({ replies: z.array(id) }).parse(await add([{ trialId, good: true }]));
  expect(JSON.stringify((await estimate()).body)).toContain('bad replies');
  const all = z.object({ replies: z.array(id) }).parse(await add([{ reply: '41', good: false }]));
  const replyIds = [...saved.replies.slice(1), ...all.replies.slice(-1)].map((r) => r.id);
  const cost = (await admin.call('POST', tests + '/estimate', { replyIds })).body;
  await admin.call('PUT', base + '/budget', { amountUsd: 0 });
  try {
    expect(
      (await admin.call('POST', tests, { replyIds, estimateId: preview.parse(cost).estimateId }))
        .status,
    ).toBe(409);
    expect(
      (await admin.call('POST', pilots, { ...pair, estimateId: pilot.estimateId })).status,
    ).toBe(409);
  } finally {
    await admin.call('PUT', base + '/budget', { amountUsd: null });
  }
  expect(cost).toMatchObject({ calls: 15, judgeCalibrated: false });
  expect((await admin.call('POST', tests, { replyIds, estimateId: 'stale' })).status).toBe(409);
  expect(
    (await admin.call('POST', tests, { replyIds, estimateId: preview.parse(cost).estimateId }))
      .status,
  ).toBe(201);
  await expect
    .poll(
      async () =>
        z.array(z.object({ state: z.string() })).parse((await admin.call('GET', tests)).body)[0]
          ?.state,
      { timeout: 90000 },
    )
    .toBe('completed');
  const [done] = z
    .array(
      z.object({
        results: z.array(z.object({ replyId: z.string() })),
        consistency: z.object({ label: z.string(), inconsistent: z.array(z.string()) }),
      }),
    )
    .parse((await admin.call('GET', tests)).body);
  for (const replyId of replyIds)
    expect(done?.results.filter((m) => m.replyId === replyId)).toHaveLength(3);
  expect(done?.consistency).toEqual({ label: '0 of 1 criteria', inconsistent: ['sum'] });
  expect((await admin.call('GET', version)).body).toMatchObject({
    consistency: { inconsistent: ['sum'] },
  });
  const path = await send(version, await reviewerFor(task));
  expect((await admin.call('GET', path)).body).toMatchObject({
    findings: [
      {
        check: 'scoring',
        source: 'platform',
        reason: 'sum was marked both ways on the same reply.',
      },
    ],
  });
  const missing = { ...rubric, criteria: [{ id: 'sum', text: 'Give 42' }] };
  const second = await save(task, missing, versionId);
  expect(
    (await admin.call('POST', base + '/rubric-tries', { versionId: second.versionId, reply: '42' }))
      .body,
  ).toMatchObject({ warnings: ['sum has no example.'] });
  await validate(second.version);
  const other = await send(second.version, await reviewerFor(task));
  expect((await admin.call('GET', other)).body).toMatchObject({
    findings: [{ source: 'platform', reason: 'sum has no example.' }],
  });
  await admin.call('PUT', task + '/draft', { ...missing, passMark: 0 });
  expect(
    await admin.call('POST', task + '/versions', {
      note: 'Impossible to fail',
      basedOnVersionId: second.versionId,
    }),
  ).toMatchObject({
    status: 422,
    body: { problems: [{ field: 'passMark', message: 'Use more than 0.' }] },
  });
});

test('an admin who wrote an inherited part is excluded until all five parts are replaced, including after a restore', async () => {
  const author = await platform.author();
  const first = await create('INHERITED', 'human_only', {
    ...content,
    reasoning: 'Original reason',
    passMark: 90,
  });
  const { task } = first;
  const adminId = z
    .object({ authorId: z.string() })
    .parse((await admin.call('GET', first.version)).body).authorId;
  async function revise(fromVersionId: string, basedOnVersionId: string, edit?: object) {
    expect((await author.call('POST', task + '/draft', { fromVersionId })).status).toBe(201);
    if (edit) await author.call('PUT', task + '/draft', edit);
    const saved = await author.call('POST', task + '/versions', {
      note: 'Revision',
      basedOnVersionId,
    });
    const { versionId } = z.object({ versionId: z.string() }).parse(saved.body);
    return { versionId, version: base + '/task-versions/' + versionId };
  }
  async function candidates() {
    const { reviewers } = z
      .object({ reviewers: z.array(id) })
      .parse((await author.call('GET', task + '/reviewers')).body);
    return reviewers.map((r) => r.id);
  }
  const second = await revise(first.versionId, first.versionId, {
    ...content,
    reasoning: 'Original reason',
    passMark: 90,
    steps: [{ ...instruction, prompt: 'Please give 42' }],
  });
  await validate(second.version);
  const available = await candidates();
  expect(available).not.toContain(adminId);
  const sendTo = (reviewerId: string | undefined) =>
    author.call('POST', second.version + '/reviews', { reviewerId });
  expect((await sendTo(adminId)).status).toBe(409);
  const path = base + '/reviews/' + id.parse((await sendTo(available[0])).body).id;
  expect((await author.call('PUT', path + '/reviewer', { reviewerId: adminId })).status).toBe(409);
  expect((await admin.call('PUT', path + '/answers/prompt', keep)).status).toBe(403);
  await author.call('POST', path + '/withdraw');
  const third = await revise(second.versionId, second.versionId, {
    steps: [
      {
        prompt: 'Give 43',
        answer: { finalAnswer: '43' },
        checks: [{ name: 'Give 43', type: 'final_answer_equals', expected: '43' }],
      },
    ],
    reasoning: 'New total',
    passMark: 85,
  });
  expect(await candidates()).toContain(adminId);
  await validate(third.version);
  const allowed = await author.call('POST', third.version + '/reviews', { reviewerId: adminId });
  expect(allowed.status).toBe(201);
  expect((await approve(admin, base + '/reviews/' + id.parse(allowed.body).id)).body).toMatchObject(
    { outcome: 'accepted' },
  );
  await revise(first.versionId, third.versionId);
  expect(await candidates()).not.toContain(adminId);
});

test('the author can edit a requested change from a check in a private draft', async () => {
  const { task, taskId, version } = await create('EDIT-RETURN', 'human_only');
  await validate(version);
  const path = await send(version, await reviewerFor(task));
  const reviewer = await platform.reviewer();
  const item = base + '/items/task/' + taskId;
  expect((await admin.call('POST', item + '/archive')).status).toBe(201);
  const reviewId = path.split('/').at(-1);
  expect((await admin.call('GET', base + '/dashboard')).body).not.toMatchObject({
    pendingActions: containsRow({ openAt: path.slice(4) }),
  });
  expect((await reviewer.call('GET', base + '/reviews')).body).not.toContainEqual(
    expect.objectContaining({ id: reviewId }),
  );
  expect((await admin.call('POST', path + '/answers/prompt/apply', {})).body).toMatchObject({
    message: 'Restore the archived item first.',
  });
  expect((await admin.call('POST', item + '/restore')).status).toBe(201);
  expect((await reviewer.call('GET', base + '/reviews')).body).toContainEqual(
    expect.objectContaining({ id: reviewId }),
  );
  expect((await reviewer.call('POST', path + '/answers/prompt/apply', {})).status).toBe(403);
  await reviewer.call('PUT', path + '/answers/prompt', change);
  for (const key of ['scoring', 'alignment'])
    await reviewer.call('PUT', path + '/answers/' + key, keep);
  await reviewer.call('POST', path + '/finish');
  expect(
    (await admin.call('POST', path + '/answers/prompt/apply', { replacement: 'Give 42 USD' })).body,
  ).toMatchObject({ content: { steps: [{ prompt: 'Give 42 USD' }] } });
  expect((await admin.call('GET', path)).body).toMatchObject({
    task: { steps: [{ prompt: 'Give 42' }] },
  });
  const seen = (await platform.engineer.call('GET', path)).body;
  expect(seen).toMatchObject({
    answersHidden: true,
    answers: [],
    outcomes: [
      { check: 'prompt', outcome: 'change_requested' },
      { check: 'scoring', outcome: 'approved' },
      { check: 'alignment', outcome: 'approved' },
    ],
  });
  expect(JSON.stringify(seen)).not.toContain('Specify units');
});
test('two changes to the same words are applied one at a time, and the next version shows what changed', async () => {
  const { task, version, versionId } = await create('SAME-WORDS', 'human_only');
  await validate(version);
  const reviewerId = await reviewerFor(task);
  const path = await send(version, reviewerId);
  const reviewer = await platform.reviewer();
  await reviewer.call('PUT', path + '/answers/prompt', change);
  const added = await reviewer.call('POST', path + '/findings', {
    check: 'prompt',
    reason: 'Name the currency',
    suggestion: { part: 'question', old: 'Give 42', new: 'Give 42 euros' },
  });
  for (const key of ['scoring', 'alignment'])
    await reviewer.call('PUT', path + '/answers/' + key, keep);
  await reviewer.call('POST', path + '/finish');
  const second = '/findings/' + firstFinding(added.body);
  const dollars = {
    path: '/answers/prompt',
    part: 'question',
    old: 'Give 42',
    new: 'Give 42 dollars',
  };
  await admin.call('POST', path + '/answers/prompt/apply', {});
  expect(z.object({ applied: z.unknown() }).parse((await admin.call('GET', path)).body)).toEqual({
    applied: [dollars],
  });
  expect((await admin.call('POST', path + second + '/apply', {})).body).toMatchObject({
    content: { steps: [{ prompt: 'Give 42 euros' }] },
  });
  expect((await admin.call('GET', path)).body).toMatchObject({
    applied: [dollars, { path: second, new: 'Give 42 euros' }],
  });
  const next = z.object({ versionId: z.string() }).parse(
    (
      await admin.call('POST', task + '/versions', {
        note: 'Currency',
        basedOnVersionId: versionId,
      })
    ).body,
  );
  const saved = base + '/task-versions/' + next.versionId;
  await validate(saved);
  expect((await admin.call('GET', await send(saved, reviewerId))).body).toMatchObject({
    previousId: null,
    previousNumber: 1,
    changes: [
      {
        part: 'question',
        old: { steps: [{ prompt: 'Give 42' }] },
        new: { steps: [{ prompt: 'Give 42 euros' }] },
      },
    ],
  });
});

test('reassignment respects a custom reviewer’s answer scope and email choices', async () => {
  const { task, version } = await create('CUSTOM-REVIEW', 'human_only');
  await validate(version);
  const path = await send(version, await reviewerFor(task));
  const account = z
    .object({ account: id })
    .parse((await platform.engineer.call('GET', '/api/session')).body).account;
  const grants = { 'task.review': 'not-own', 'rubric.view': 'yes', 'answer.view': 'own' };
  const role = id.parse(
    (await admin.call('POST', '/api/roles', { name: 'Review coordinator', grants })).body,
  );
  const person = base + '/people/' + account.id;
  const choices = '/api/account/emails';
  const mail = async () =>
    z
      .array(z.object({ kind: z.string(), to: z.string() }))
      .parse((await admin.call('GET', '/api/emails')).body)
      .filter((m) => m.kind === 'review_request' && m.to === 'engineer@test.example');
  try {
    await admin.call('PUT', person, { roles: ['engineer', role.id] });
    expect(
      (await platform.engineer.call('PUT', choices, [{ kind: 'review_request', on: false }]))
        .status,
    ).toBe(200);
    const before = await mail();
    expect((await admin.call('PUT', path + '/reviewer', { reviewerId: account.id })).status).toBe(
      200,
    );
    expect(await mail()).toEqual(before);
    const detail = (await platform.engineer.call('GET', path)).body;
    expect(detail).toMatchObject({ mine: true, answersHidden: true });
    expect(detail).not.toHaveProperty('task');
  } finally {
    await platform.engineer.call('PUT', choices, [{ kind: 'review_request', on: true }]);
    await admin.call('PUT', person, { roles: ['engineer'] });
    await admin.call('DELETE', '/api/roles/' + role.id);
  }
});

test('a copy of an approved task starts a separate review with no carried answers', async () => {
  const reviewer = await platform.reviewer();
  const source = await create('COPY-REVIEW', 'human_only');
  const reviewerId = await reviewerFor(source.task);
  await validate(source.version);
  const original = await send(source.version, reviewerId);
  expect((await approve(reviewer, original)).body).toMatchObject({ outcome: 'accepted' });
  const set = id.parse(
    (await admin.call('POST', base + '/task-sets', { name: 'Review copies' })).body,
  );
  const { taskId } = z.object({ taskId: z.guid() }).parse(
    (
      await admin.call('POST', source.version + '/copy', {
        projectId: platform.project,
        taskSetId: set.id,
      })
    ).body,
  );
  const task = base + '/tasks/' + taskId;
  await admin.call('PATCH', task, { reviewMode: 'human_only' });
  const copy = await admin.call('POST', task + '/versions', {
    basedOnVersionId: null,
    note: 'Copy',
  });
  expect(copy.body).toMatchObject({ state: 'draft', number: 1, inUseVersionId: null });
  const { versionId } = z.object({ versionId: z.guid() }).parse(copy.body);
  const version = base + '/task-versions/' + versionId;
  await validate(version);
  const review = await send(version, reviewerId);
  expect((await reviewer.call('GET', review)).body).toMatchObject({
    taskSetId: set.id,
    taskSetName: 'Review copies',
    previousId: null,
    answers: [],
    state: 'open',
  });
  expect((await reviewer.call('GET', original)).body).toMatchObject({
    taskSetId: platform.project,
    taskSetName: 'Project tasks',
    outcome: 'accepted',
  });
  expect((await approve(reviewer, review)).body).toMatchObject({ outcome: 'accepted' });
  const publication = await admin.call('POST', base + '/task-sets/' + set.id + '/versions', {
    note: 'Independent',
  });
  expect(publication.body).toMatchObject({ taskVersionIds: [versionId] });
  expect((await admin.call('DELETE', base + '/items/task/' + taskId)).status).toBe(409);
  expect((await admin.call('POST', base + '/items/task/' + taskId + '/archive')).status).toBe(201);
  await admin.call('POST', base + '/items/task_set/' + set.id + '/archive');
  expect((await admin.call('GET', base + '/task-sets/' + set.id + '/versions')).body).toMatchObject(
    [{ taskVersionIds: [versionId] }],
  );
  expect((await admin.call('GET', source.version)).body).toMatchObject({ state: 'accepted' });
});

test('Oracle makes a final, attributed decision on validated tasks and assigned reviews', async () => {
  const reviewer = await platform.reviewer();
  const quote = { words: 'Give 42', file: null };
  const accept = {
    action: 'accept',
    prompt: 'One clear request.',
    scoring: 'The exact value is testable.',
    alignment: 'The check covers the whole request.',
    requests: [quote],
    links: [{ ...quote, kind: 'check', id: 'Give 42' }],
    findings: [],
  };
  for (const mode of ['human_only', 'none', 'ai_only', 'ai_and_human']) {
    const { task, version, versionId } = await create('ORACLE-' + mode, mode);
    const path = base + '/oracle-reviews/' + versionId;
    expect((await admin.call('POST', path, accept)).status).toBe(403);
    expect((await reviewer.call('POST', path, accept)).status).toBe(409);
    await validate(version);
    const assigned = mode === 'human_only' ? await send(version, await reviewerFor(task)) : null;
    const { actions } = z
      .object({ actions: z.array(z.string()) })
      .parse((await reviewer.call('GET', path)).body);
    expect(actions).toContain('accept');
    expect((await reviewer.call('POST', path, { ...accept, links: [] })).status).toBe(409);
    const result = await reviewer.call('POST', path, accept);
    expect(result.body).toMatchObject({ state: 'finished', outcome: 'accepted' });
    const reviewId = z.object({ reviewId: z.guid() }).parse(result.body).reviewId;
    const review = base + '/reviews/' + reviewId;
    if (assigned) expect(review).toBe(assigned);
    expect((await reviewer.call('GET', review)).body).toMatchObject({
      ai: { model: 'Oracle', submittedBy: { name: 'Reviewer' } },
      aiCalls: 0,
      state: 'finished',
      mode,
      outcome: 'accepted',
      answers: [],
      undecided: [],
    });
    expect((await admin.call('GET', version)).body).toMatchObject({
      state: 'accepted',
      inUseVersionId: versionId,
      review: { reviewId, mode, label: 'accepted by Oracle via Reviewer' },
    });
    expect((await reviewer.call('POST', path, accept)).status).toBe(409);
    expect((await reviewer.call('POST', path, { ...accept, action: 'feedback' })).status).toBe(201);
    expect((await admin.call('GET', version)).body).toMatchObject({
      state: 'accepted',
      review: { reviewId },
    });
  }
});

test('Oracle resolves assigned findings and keeps the previous AI evidence', async () => {
  await assignModel();
  const reviewer = await platform.reviewer();
  const { task, version, versionId } = await scripted('ORACLE-PRIOR', 'problem', 'ai_and_human');
  const review = await send(version, await reviewerFor(task));
  const prior = await wait(review, 'open');
  const findingId = firstFinding(prior);
  const path = base + '/oracle-reviews/' + versionId;
  expect((await reviewer.call('GET', path)).body).toMatchObject({
    activeReview: { state: 'open', assignedToMe: true, findings: [{ id: findingId }] },
  });
  const quote = { words: 'Give 42', file: null };
  const decision = {
    action: 'accept',
    prompt: 'No currency required.',
    scoring: 'Exact value.',
    alignment: 'The check covers the prompt.',
    requests: [quote],
    links: [{ ...quote, kind: 'check', id: 'Give 42' }],
    findings: [],
  };
  expect((await reviewer.call('POST', path, decision)).status).toBe(409);
  const keep = [{ findingId, reason: 'The question asks for the number only.' }];
  expect((await reviewer.call('POST', path, { ...decision, keep })).body).toMatchObject({
    outcome: 'accepted',
    findings: [{ id: findingId, decision: 'keep', decisionReason: keep[0]?.reason }],
  });
  expect((await admin.call('GET', review)).body).toMatchObject({
    ai: { model: 'Oracle' },
    priorAi: { model: 'mistral-5-nano' },
    aiCalls: 1,
    answers: [],
  });
});
