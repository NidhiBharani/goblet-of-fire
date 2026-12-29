import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { Platform, Visitor, newPassword, sampleProject, usePasswordLink } from './platform.js';

let platform: Platform, app: NestExpressApplication, admin: Visitor, author: Visitor;
let reviewer: Visitor, engineer: Visitor, projectId: string, base: string, oracle: string;
beforeAll(async () => {
  const password = newPassword();
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: password });
  const started = await platform.startApi();
  app = started.app;
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  const member = async (role: string) => {
    const visitor = new Visitor(started.origin);
    await visitor.signIn(role + '@test.example', password);
    return visitor;
  };
  author = await member('author');
  reviewer = await member('reviewer');
  engineer = await member('engineer');
  projectId = await sampleProject(author);
  base = '/api/projects/' + projectId;
  oracle = base + '/oracle-reviews';
});
afterAll(async () => {
  await app.close();
  await platform.stop();
});

const quote = { file: null, words: 'Give the total' };
const issue = {
  check: 'prompt',
  reason: 'The unit is unspecified.',
  suggestion: { part: 'question', old: 'Give the total', new: 'Give the total in dollars' },
};
const feedback = {
  prompt: 'Specify units.',
  scoring: 'The numerical check and criterion are consistent.',
  alignment: 'Both require the same total.',
  requests: [quote],
  links: [
    { kind: 'criterion', id: 'sum', ...quote },
    { kind: 'check', id: 'total', ...quote },
  ],
  findings: [issue],
};
const hash = z.object({ contentHash: z.string() });
const version = z.object({ versionId: z.guid() });
const page = z.object({ versions: z.array(version), nextCursor: z.guid().nullable() });

async function upload(key: string, mode: string) {
  const form = new FormData();
  const files = {
    'task.yaml': `key: ${key}
name: Total
tags: { focus: Arithmetic, measures: control }
review_mode: ${mode}
checks:
  - { name: total, type: final_answer_contains, expected: "42" }
criteria:
  - { id: sum, text: Correct total, passExample: "42", failExample: "40", required: true }
`,
    'prompt.md': 'Give the total of 15 and 27',
    'solution/answer.md': '42',
  };
  for (const [name, value] of Object.entries(files))
    form.append('files', new Blob([value]), key + '/' + name);
  const path = base + '/task-imports?taskSetId=' + projectId;
  const { token } = z.object({ token: z.string() }).parse((await author.upload(path, form)).body);
  const rows = await author.upload(path + '&confirm=' + token, form);
  const [{ taskId, id }] = z.tuple([z.object({ taskId: z.guid(), id: z.guid() })]).parse(rows.body);
  return { id, task: base + '/tasks/' + taskId };
}

test('an upload is private and Oracle advice only describes the exact draft inspected', async () => {
  const { task, id } = await upload('PRIVATE', 'ai_and_human');
  const path = oracle + '/' + id;
  const own = page.parse((await author.call('GET', oracle)).body);
  expect(own.versions.some((v) => v.versionId === id)).toBe(true);
  const others = page.parse((await admin.call('GET', oracle)).body);
  expect(others.versions.some((v) => v.versionId === id)).toBe(false);
  expect((await admin.call('GET', path)).status).toBe(404);
  expect((await admin.call('POST', path, feedback)).status).toBe(404);
  const read = await author.call('GET', path);
  expect(read.body).toMatchObject({
    privateDraft: true,
    task: {
      steps: [
        {
          prompt: 'Give the total of 15 and 27',
          criteria: [{ id: 'sum', required: true, passExample: '42', failExample: '40' }],
          checks: [{ name: 'total', expected: '42' }],
          answer: { finalAnswer: '42' },
        },
      ],
    },
  });
  const data = { ...feedback, ...hash.parse(read.body) };
  expect((await author.call('POST', path, feedback)).status).toBe(409);
  expect((await author.call('POST', path, data)).body).toMatchObject({
    state: 'advisory',
    findings: [issue],
  });
  expect((await author.call('GET', task + '/draft')).body).toMatchObject({
    oracleAdvice: { findings: [issue] },
  });
  await author.call('PUT', task + '/draft', { steps: [{ prompt: 'Changed' }] });
  expect((await author.call('POST', path, data)).status).toBe(409);
  expect((await author.call('GET', task + '/draft')).body).toMatchObject({ oracleAdvice: null });
  expect((await author.call('GET', path)).body).toMatchObject({ oracleAdvice: null });
});

test('saved findings are visible without accepting, assigning or calling a model', async () => {
  const { task } = await upload('SAVED', 'ai_only');
  const saved = await author.call('POST', task + '/versions', {
    note: 'Upload',
    basedOnVersionId: null,
  });
  const { versionId } = version.parse(saved.body);
  const path = oracle + '/' + versionId;
  const read = await reviewer.call('GET', path);
  expect(read.body).toMatchObject({
    privateDraft: false,
    reviewMode: 'ai_only',
    state: 'draft',
    targets: [
      { kind: 'check', id: 'total', step: 1 },
      { kind: 'criterion', id: 'sum', step: 1 },
    ],
  });
  expect((await engineer.call('GET', path)).status).toBe(403);
  expect((await reviewer.call('POST', path, feedback)).status).toBe(201);
  const elsewhere = z
    .object({ id: z.guid() })
    .parse((await admin.call('POST', '/api/projects', { name: 'Other' })).body);
  const other = '/api/projects/' + elsewhere.id + '/oracle-reviews/' + versionId;
  expect((await admin.call('GET', other)).status).toBe(404);
  expect((await admin.call('POST', other, feedback)).status).toBe(404);
  expect((await author.call('POST', path, { ...feedback, outcome: 'accepted' })).status).toBe(400);
  expect((await author.call('POST', path, { ...feedback, scoring: ' ' })).status).toBe(400);
  const result = await author.call('POST', path, feedback);
  expect(result.status).toBe(201);
  const { reviewId } = z.object({ reviewId: z.guid() }).parse(result.body);
  const review = base + '/reviews/' + reviewId;
  expect((await author.call('GET', review)).body).toMatchObject({
    state: 'advisory',
    outcome: null,
    aiCalls: 0,
    reviewerId: null,
    answers: [],
    ai: { model: 'Oracle', answers: { scoring: feedback.scoring } },
    findings: [{ ...issue, source: 'oracle', decision: null }],
  });
  expect((await engineer.call('GET', review)).body).toMatchObject({
    answersHidden: true,
    ai: null,
    findings: [],
  });
  expect((await author.call('POST', review + '/withdraw')).status).toBe(409);
  expect((await admin.call('POST', review + '/finish')).status).toBe(403);
  expect((await author.call('GET', base + '/task-versions/' + versionId)).body).toMatchObject({
    state: 'draft',
    oracleReviewId: reviewId,
  });
  expect((await author.call('POST', path, { ...feedback, findings: [] })).body).toMatchObject({
    state: 'advisory',
    findings: [],
  });
  expect((await author.call('GET', review)).body).toMatchObject({ findings: [issue] });
  const next = page.parse((await author.call('GET', oracle + '?limit=1')).body);
  expect(next.versions).toHaveLength(1);
  expect(next.nextCursor).toBeTruthy();
  const second = page.parse(
    (await author.call('GET', oracle + '?limit=1&cursor=' + String(next.nextCursor))).body,
  );
  expect(second.versions).toHaveLength(1);
  expect(second.versions).not.toEqual(next.versions);
});

test.each(['human_only', 'none', 'ai_only', 'ai_and_human'])(
  'Oracle requests changes in %s mode without model calls or author approval',
  async (mode) => {
    const { id, task } = await upload('MODE-' + mode, mode);
    const draft = oracle + '/' + id;
    const read = await author.call('GET', draft);
    expect(read.status).toBe(200);
    const request = { ...feedback, action: 'request_changes' };
    expect(
      (await author.call('POST', draft, { ...request, ...hash.parse(read.body) })).status,
    ).toBe(409);
    const saved = await author.call('POST', task + '/versions', {
      note: 'Review',
      basedOnVersionId: null,
    });
    const { versionId } = version.parse(saved.body);
    const path = oracle + '/' + versionId;
    expect((await author.call('POST', path, request)).status).toBe(403);
    expect(
      (await reviewer.call('POST', path, { ...request, action: 'accept', findings: [] })).status,
    ).toBe(409);
    expect((await reviewer.call('POST', path, { ...request, findings: [] })).status).toBe(409);
    const result = await reviewer.call('POST', path, request);
    expect(result.body).toMatchObject({
      state: 'finished',
      outcome: 'changes_requested',
      findings: [{ ...issue, decision: 'change' }],
    });
    const {
      reviewId,
      findings: [finding],
    } = z
      .object({ reviewId: z.guid(), findings: z.tuple([z.object({ id: z.guid() })]) })
      .parse(result.body);
    const review = base + '/reviews/' + reviewId;
    expect((await author.call('GET', review)).body).toMatchObject({
      ai: { submittedBy: { name: 'Reviewer' } },
      aiCalls: 0,
      answers: [],
      state: 'finished',
      review: {
        state: 'changes_requested',
        mode,
        label: 'changes requested by Oracle via Reviewer',
      },
    });
    expect((await reviewer.call('POST', path, request)).status).toBe(409);
    const edit = review + '/findings/' + finding.id;
    expect((await author.call('POST', edit + '/dismiss', { reason: 'Ignore' })).status).toBe(409);
    expect((await author.call('POST', edit + '/apply')).body).toMatchObject({
      basedOnVersionId: versionId,
      content: { steps: [{ prompt: 'Give the total in dollars of 15 and 27' }] },
    });
    expect((await author.call('GET', path)).body).toMatchObject({
      state: 'changes_requested',
      task: { steps: [{ prompt: 'Give the total of 15 and 27' }] },
    });
  },
);

test('an admin who wrote an unchanged part cannot decide the next version', async () => {
  const { task } = await upload('COAUTHORS', 'ai_only');
  const save = async (who: Visitor, basedOnVersionId: string | null) =>
    version.parse(
      (await who.call('POST', task + '/versions', { note: 'Revision', basedOnVersionId })).body,
    ).versionId;
  const first = await save(author, null);
  const original = z
    .object({ content: z.record(z.string(), z.json()) })
    .parse((await admin.call('POST', task + '/draft', { fromVersionId: first })).body);
  await admin.call('PUT', task + '/draft', { ...original.content, reasoning: 'Use dollars' });
  const second = await save(admin, first);
  await author.call('POST', task + '/draft', { fromVersionId: second });
  const third = await save(author, second);
  const path = oracle + '/' + third;
  expect((await admin.call('GET', path)).body).toMatchObject({ actions: ['feedback'] });
  expect((await admin.call('POST', path, { ...feedback, action: 'request_changes' })).status).toBe(
    403,
  );
  const bad = { ...issue, suggestion: { ...issue.suggestion, old: 'Not in this task' } };
  expect(
    (await reviewer.call('POST', path, { ...feedback, findings: [bad], action: 'request_changes' }))
      .status,
  ).toBe(409);
  expect(
    (
      await reviewer.call('POST', path, {
        ...feedback,
        links: [{ ...quote, kind: 'criterion', id: 'invented' }],
      })
    ).status,
  ).toBe(409);
  expect((await admin.call('GET', path)).body).toMatchObject({ state: 'draft' });
});
