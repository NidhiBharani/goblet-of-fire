import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { resolve } from 'node:path';
import { beforeAll, afterAll, expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
import { Platform, Visitor, sampleProject, usePasswordLink, newPassword } from './platform.js';
import { startGradingService, type RunningService } from './services.js';

let app: NestExpressApplication,
  platform: Platform,
  grading: RunningService,
  origin: string,
  projectId: string,
  admin: Visitor;
const password = newPassword();
beforeAll(async () => {
  grading = await startGradingService();
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: password, GRADING_URL: grading.url });
  ({ app, origin } = await platform.startApi());
  admin = new Visitor(origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  projectId = await sampleProject(admin);
});
afterAll(async () => {
  await app.close();
  await platform.stop();
  await grading.stop();
});

async function member(name: string) {
  const who = new Visitor(origin);
  expect((await who.signIn(name + '@test.example', password)).status).toBe(204);
  return who;
}
async function connect(who: Visitor, project?: string) {
  const client = new Client({ name: 'goblet-user', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve('dist/mcp/main.js')],
    env: {
      GOBLET_URL: origin,
      GOBLET_SESSION: who.cookie.slice('goblet_session='.length),
      ...(project && { GOBLET_PROJECT_ID: project }),
    },
  });
  await client.connect(transport);
  onTestFinished(async () => {
    await client.close();
  });
  const names = (await client.listTools()).tools.map((t) => t.name);
  expect(names).toEqual(
    expect.arrayContaining([
      'search_api',
      'list_tasks',
      'set_rubric_draft',
      'submit_oracle_review',
      'diagnose_failure',
      'get_judge_assessment',
    ]),
  );
  expect(names).not.toContain('import_tasks');
  return async (
    name: string,
    args: Record<string, unknown> = {},
    error = false,
  ): Promise<unknown> => {
    const res = await client.callTool({ name, arguments: args });
    const text = z
      .tuple([z.object({ type: z.literal('text'), text: z.string() })])
      .parse(res.content)[0].text;
    expect(!!res.isError, error ? name : text.slice(0, 300)).toBe(error);
    return error ? text : JSON.parse(text);
  };
}
test.each(['admin', 'author', 'reviewer', 'engineer', 'decision-maker'])(
  '%s has the same project permissions over stdio as over HTTP',
  async (role) => {
    const visit = role === 'admin' ? admin : await member(role);
    const run = await connect(visit);
    expect(await run('select_project', { projectId })).toMatchObject({ id: projectId });
    const routes = z.object({ total: z.number() }).parse(await run('search_api'));
    expect(routes.total).toBeGreaterThan(150);
    expect(await run('read_api', { operation: 'GET /projects/:projectId/tasks' })).toEqual(
      (await visit.call('GET', '/api/projects/' + projectId + '/tasks')).body,
    );
    expect(await run('list_tasks')).toBeInstanceOf(Array);
    expect(await run('read_api', { operation: 'GET /session' })).toEqual(
      (await visit.call('GET', '/api/session')).body,
    );
    if (role === 'reviewer') expect(await run('list_oracle_failures')).toMatchObject({ total: 0 });
    const tasks = { operation: 'POST /projects/:projectId/tasks' };
    expect(await run('describe_api', tasks)).toMatchObject({
      body: { properties: { tags: {}, key: {} } },
    });
    if (!['admin', 'author'].includes(role))
      expect(await run('write_api', { ...tasks, body: {} }, true)).toContain('403');
    const runs = { operation: 'GET /projects/:projectId/runs' };
    if (role === 'reviewer') expect(await run('read_api', runs, true)).toContain('403');
    else expect(await run('read_api', runs)).toMatchObject({ runs: [] });
  },
);

test('custom role uses the catalog and cannot escalate by switching projects or injecting path segments', async () => {
  const who = await member('second-engineer');
  const { account } = z
    .object({ account: z.object({ id: z.guid() }) })
    .parse((await who.call('GET', '/api/session')).body);
  const custom = z.object({ id: z.guid() }).parse(
    (
      await admin.call('POST', '/api/roles', {
        name: 'Task reader',
        grants: { 'project.view': 'yes', 'task.view': 'yes' },
      })
    ).body,
  );
  expect(
    (
      await admin.call('PUT', '/api/projects/' + projectId + '/people/' + account.id, {
        roles: [custom.id],
      })
    ).status,
  ).toBe(204);
  const run = await connect(who, projectId);
  expect(await run('list_tasks')).toBeInstanceOf(Array);
  expect(await run('read_api', { operation: 'GET /projects/:projectId/runs' }, true)).toContain(
    '403',
  );
  expect(
    await run(
      'read_api',
      { operation: 'GET /projects/:projectId/tasks', params: { projectId: 'other' } },
      true,
    ),
  ).toContain('configured project');
  expect(
    await run(
      'read_api',
      { operation: 'GET /projects/:projectId/runs/:runId', params: { runId: '../tasks' } },
      true,
    ),
  ).toContain('Invalid'.toLowerCase());
  expect(await run('read_api', { operation: 'GET /proxy-link' }, true)).toContain(
    'Unknown operation',
  );
  expect(await run('write_api', { operation: 'GET /projects' }, true)).toContain('read_api');
  await who.call('DELETE', '/api/session');
  expect(await run('list_tasks', {}, true)).toContain('401');
});

const revision = z.object({ taskId: z.guid(), revision: z.string() });
test('authors edit task metadata and an admin can delete an unused task', async () => {
  const author = await connect(await member('author'), projectId);
  const { taskId } = revision.parse(
    await author('create_task', {
      taskSetId: projectId,
      key: 'MCP-SCRATCH',
      name: 'Temporary task',
      tags: { focus: 'Orders', measures: 'control' },
    }),
  );
  const name = 'Lookup by order number';
  expect(await author('update_task', { taskId, name })).toMatchObject({ name });
  const row: unknown = expect.objectContaining({ taskId, name });
  expect(await author('list_tasks')).toContainEqual(row);
  expect(await author('delete_task', { taskId }, true)).toContain('403');
  const remove = await connect(admin, projectId);
  expect(await remove('delete_task', { taskId })).toEqual({ status: 204 });
  expect(await author('list_tasks')).not.toContainEqual(row);
});

test('CRUD, task and step files, Oracle review and Judge marks through a real MCP process', async () => {
  const run = await connect(await member('author'), projectId);
  const prompt = 'Ask for both identifiers.';
  const draft = revision.parse(
    await run('create_task', {
      taskSetId: projectId,
      key: 'TRACK',
      name: 'Track an order',
      reviewMode: 'ai_and_human',
      tags: { focus: 'Support', measures: 'control' },
    }),
  );
  const step = revision.parse(
    await run('put_task_step', {
      ...draft,
      step: 1,
      prompt,
      finalAnswer: 'Order ID and postcode, please.',
    }),
  );
  const taskFile = revision.parse(
    await run('put_task_file', { ...step, step: null, path: 'policy.txt', content: 'No dates.' }),
  );
  const file = revision.parse(
    await run('put_task_file', {
      ...taskFile,
      step: 1,
      path: 'context.txt',
      content: 'Order number and delivery postcode.',
    }),
  );
  expect(await run('get_task', { taskId: draft.taskId })).toMatchObject({
    content: {
      startingFiles: [{ path: 'policy.txt' }],
      steps: [{ files: [{ path: 'context.txt' }] }],
    },
  });
  expect(
    await run('put_task_file', { ...step, step: null, path: 'invalid', content: 'old' }, true),
  ).toContain('draft changed');
  const removed = revision.parse(
    await run('delete_task_file', { ...file, step: 1, path: 'context.txt' }),
  );
  // The same path can hold a task input and an independent subtask solution.
  const solution = { step: 1, purpose: 'solution', path: 'policy.txt' };
  const content = 'π'.repeat(56000);
  const attached = revision.parse(await run('put_task_file', { ...removed, ...solution, content }));
  expect(await run('get_task', { taskId: draft.taskId })).toMatchObject({
    content: {
      startingFiles: [{ path: 'policy.txt', content: 'No dates.' }],
      steps: [{ answer: { files: [{ path: 'policy.txt', content }] } }],
    },
  });
  const cleared = revision.parse(await run('delete_task_file', { ...attached, ...solution }));
  const withRule = revision.parse(
    await run('set_rubric_draft', {
      ...cleared,
      step: 1,
      criteria: [
        { id: 'lookup', text: 'Requests both identifiers.', required: true, weight: 0.17 },
      ],
      passMark: 100,
    }),
  );
  const version = z
    .object({ versionId: z.guid() })
    .parse(await run('save_task_version', { ...withRule, note: 'Assess meaning' }));
  expect(await run('get_oracle_task', version)).toMatchObject({ task: { steps: [{ prompt }] } });
  const quote = { file: null, words: prompt };
  expect(
    await run('submit_oracle_review', {
      ...version,
      prompt: 'Clear',
      scoring: 'Both facts',
      alignment: 'Direct',
      requests: [quote],
      links: [{ ...quote, kind: 'criterion', id: 'lookup' }],
      findings: [],
    }),
  ).toMatchObject({ state: 'advisory' });
  const reply = 'May I have the postcode and your order ID?';
  const input = { ...version, step: 1, trajectory: [{ session: 1, prompt, reply }] };
  const mark = { id: 'lookup', met: true, reason: 'Both requested', quote: reply };
  expect(await run('grade_rubric_example', { ...input, marks: [mark] })).toMatchObject({
    passed: true,
    score: 100,
  });
  expect(
    await run(
      'grade_rubric_example',
      { ...input, marks: [{ ...mark, quote: 'fabricated' }] },
      true,
    ),
  ).toContain('400');
  const copy = revision.parse(await run('start_task_draft', { taskId: draft.taskId, ...version }));
  const deleted = revision.parse(await run('delete_rubric', { ...copy, step: 1 }));
  expect(await run('discard_task_draft', deleted)).toMatchObject({ count: 1 });
});

test('a Reviewer returns a task through Oracle over stdio and its author sees the decision', async () => {
  const author = await connect(await member('author'), projectId);
  const reviewer = await connect(await member('reviewer'), projectId);
  const draft = revision.parse(
    await author('create_task', {
      taskSetId: projectId,
      key: 'MCP-ORACLE-ORDER',
      name: 'Order amount',
      reviewMode: 'human_only',
      tags: { focus: 'Orders', measures: 'control' },
    }),
  );
  const prompt = 'Give the total for two items at $21 each.';
  const step = revision.parse(
    await author('put_task_step', {
      ...draft,
      step: 1,
      prompt,
      finalAnswer: '42',
      checks: [{ name: 'Total', type: 'final_answer_equals', expected: '42' }],
    }),
  );
  const version = z
    .object({ versionId: z.guid() })
    .parse(await author('save_task_version', { ...step, note: 'Review the required format' }));
  const actions = z.object({ actions: z.array(z.string()) });
  expect(actions.parse(await reviewer('get_oracle_task', version)).actions).toContain(
    'request_changes',
  );
  const request = { words: prompt, file: null };
  const decision = {
    ...version,
    action: 'request_changes',
    prompt: 'The response format is unspecified.',
    scoring: 'Only the bare number passes.',
    alignment: 'The check excludes valid currency formatting.',
    requests: [request],
    links: [{ ...request, kind: 'check', id: 'Total' }],
    findings: [
      {
        check: 'alignment',
        reason: 'The check rejects a response with a dollar sign.',
        suggestion: { part: 'question', old: prompt, new: prompt + ' Reply with digits only.' },
      },
    ],
  };
  expect(await author('submit_oracle_review', decision, true)).toContain('403');
  const result = await reviewer('submit_oracle_review', decision);
  expect(result).toMatchObject({
    state: 'finished',
    outcome: 'changes_requested',
    findings: [{ source: 'oracle', decision: 'change' }],
  });
  const { reviewId } = z.object({ reviewId: z.guid() }).parse(result);
  expect(await author('get_task', { ...version, taskId: draft.taskId })).toMatchObject({
    state: 'changes_requested',
    review: { reviewId, label: 'changes requested by Oracle via Reviewer' },
    steps: [{ prompt }],
  });
});

test('catalog writes protect private drafts and report validation problems by field', async () => {
  const run = await connect(await member('author'), projectId);
  const draft = revision.parse(
    await run('create_task', {
      taskSetId: projectId,
      key: 'MCP-CATALOG-REVISION',
      name: 'Catalog draft protection',
      tags: { focus: 'Orders', measures: 'control' },
    }),
  );
  const params = { taskId: draft.taskId };
  const task = '/projects/:projectId/tasks/:taskId';
  const replace = 'PUT ' + task + '/draft';
  const discard = 'DELETE ' + task + '/draft';
  const save = 'POST ' + task + '/versions';
  const start = 'POST ' + task + '/draft';
  const body = { basedOnVersionId: null, note: 'Catalog save' };
  const incomplete = { steps: [{ prompt: 'Give the total.' }] };
  const info = z
    .object({ revision: z.string() })
    .parse(await run('describe_api', { operation: replace }));
  expect(info.revision).toContain('get_task');
  for (const request of [
    { operation: replace, body: incomplete },
    { operation: discard },
    { operation: save, body },
  ]) {
    expect(await run('write_api', { ...request, params }, true)).toContain('revision');
  }
  await run('write_api', {
    operation: replace,
    params,
    revision: draft.revision,
    body: incomplete,
  });
  const edited = revision.parse(await run('get_task', params));
  const problem = await run(
    'write_api',
    { operation: save, params, revision: edited.revision, body },
    true,
  );
  expect(problem).toContain('422');
  expect(problem).toContain('steps.0.checks');
  expect(problem).toContain('Give a check or a rubric.');
  expect(await run('save_task_version', { ...edited, note: 'Incomplete' }, true)).toContain(
    'steps.0.answer',
  );
  const final = revision.parse(
    await run('put_task_step', {
      ...edited,
      step: 1,
      prompt: 'Give the total.',
      finalAnswer: '42',
      checks: [{ name: 'Total', type: 'final_answer_equals', expected: '42' }],
    }),
  );
  for (const request of [
    { operation: replace, body: incomplete },
    { operation: discard },
    { operation: save, body },
  ]) {
    expect(
      await run('write_api', { ...request, params, revision: edited.revision }, true),
    ).toContain('412');
  }
  const { versionId } = z
    .object({ versionId: z.guid() })
    .parse(await run('write_api', { operation: save, params, revision: final.revision, body }));
  const preview = await run('read_api', {
    operation: 'GET ' + task + '/draft',
    params,
    query: { fromVersionId: versionId },
  });
  expect(preview).toMatchObject({ preview: true, basedOnVersionId: versionId });
  expect(await run('get_task', params, true)).toContain('404');
  const copy = { operation: start, params, body: { fromVersionId: versionId } };
  const { id: draftId } = z.object({ id: z.guid() }).parse(await run('write_api', copy));
  expect(await run('write_api', copy, true)).toContain('412');
  const drafts = '/projects/:projectId/drafts';
  for (const request of [
    { operation: 'POST ' + drafts, body: { kind: 'task', fromVersionId: versionId } },
    { operation: 'PUT ' + drafts + '/:draftId', params: { draftId }, body: incomplete },
    { operation: 'DELETE ' + drafts + '/:draftId', params: { draftId } },
    {
      operation: 'POST ' + drafts + '/:draftId/save',
      params: { draftId },
      body: { reason: 'Save again', seenVersionId: versionId },
    },
  ]) {
    expect(await run('write_api', request, true)).toContain('task draft');
  }
  const fresh = revision.parse(await run('get_task', params));
  expect(
    await run('write_api', { operation: discard, params, revision: fresh.revision }),
  ).toMatchObject({ count: 1 });
});
