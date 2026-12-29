import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
import type { Call } from '../src/mcp/client.js';
import { registerRubrics } from '../src/mcp/rubrics.js';

const taskId = '00000000-0000-4000-8000-000000000001';
const versionId = '00000000-0000-4000-8000-000000000002';
const draftPath = `/tasks/${taskId}/draft`;
const criterion = { id: 'total', text: 'States the total', weight: 0.17, required: true };
const step = {
  prompt: 'Give the total and tax.',
  checks: [{ type: 'final_answer_equals', name: 'Code', expected: '1/3' }],
  answer: { finalAnswer: '1/3' },
};
const content = {
  steps: [step, { prompt: 'Explain.', limits: { tokens: 100 } }],
  startingFiles: [{ path: 'notes', content: 'untouched' }],
};
const draft = { taskId, basedOnVersionId: versionId, content, source: 'written' };
const revision = z.object({ revision: z.string() });

async function connect(call: Call) {
  const server = new McpServer({ name: 'goblet', version: '1' });
  registerRubrics(server, call);
  const client = new Client({ name: 'author', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  return async (name: string, args: Record<string, unknown>, error = false): Promise<unknown> => {
    const response = await client.callTool({ name, arguments: args });
    const text = z
      .tuple([z.object({ type: z.literal('text'), text: z.string() })])
      .parse(response.content)[0].text;
    expect(Boolean(response.isError), text).toBe(error);
    return error ? text : JSON.parse(text);
  };
}

test('the caller changes one step rubric in a private draft and saves a version separately', async () => {
  let current: unknown = draft;
  const writes: unknown[] = [];
  const run = await connect((method, path, body) => {
    if (method === 'GET' && path === draftPath) return Promise.resolve(current);
    writes.push({ method, path, body });
    if (method === 'PUT' && path === draftPath) current = { ...draft, content: body };
    return Promise.resolve(method === 'PUT' ? current : { taskId, versionId, number: 2 });
  });
  const before = revision.parse(await run('get_rubric', { taskId }));
  const changed = revision.parse(
    await run('set_rubric_draft', {
      taskId,
      ...before,
      step: 1,
      criteria: [criterion],
      passMark: 77.5,
      goodReplies: ['1/3'],
      badReplies: ['1/4'],
    }),
  );
  expect(changed).not.toEqual(before);
  expect(writes).toEqual([
    {
      method: 'PUT',
      path: draftPath,
      body: {
        ...content,
        steps: [
          {
            ...step,
            answer: { ...step.answer, goodReplies: ['1/3'], badReplies: ['1/4'] },
            criteria: [{ ...criterion, passExample: '', failExample: '' }],
            passMark: 77.5,
          },
          content.steps[1],
        ],
      },
    },
  ]);
  await run('save_task_version', { taskId, ...changed, note: 'Require the total.' });
  expect(writes[1]).toEqual({
    method: 'POST',
    path: `/tasks/${taskId}/versions`,
    body: {
      basedOnVersionId: versionId,
      note: 'Require the total.',
    },
  });
});

test('editing a saved whole Task rubric keeps the other draft fields, answers and examples', async () => {
  const old = {
    ...content,
    answer: { finalAnswer: 'Old', files: [{ path: 'proof', content: 'Proof' }] },
    criteria: [{ ...criterion, passExample: 'Correct', failExample: 'Incorrect' }],
  };
  const writes: unknown[] = [];
  const run = await connect((method, path, body) => {
    if (method === 'GET' && path === '/task-versions/' + versionId)
      return Promise.resolve({
        taskId,
        versionId,
        hasMyDraft: false,
        ...old,
        // The version read includes display-only Check fields that are invalid on a draft.
        steps: [
          { ...step, checks: step.checks.map((c) => ({ ...c, path: null })) },
          content.steps[1],
        ],
      });
    writes.push({ method, path, body });
    return Promise.resolve({ ...draft, content: method === 'POST' ? old : body });
  });
  const base = revision.parse(await run('get_rubric', { taskId, versionId }));
  const changed = { ...criterion, text: 'States the total including tax' };
  await run('set_rubric_draft', {
    taskId,
    ...base,
    step: null,
    criteria: [changed],
    passMark: 85,
    finalAnswer: '1/3',
  });
  expect(writes).toEqual([
    { method: 'POST', path: draftPath, body: { fromVersionId: versionId } },
    {
      method: 'PUT',
      path: draftPath,
      body: {
        ...old,
        answer: { ...old.answer, finalAnswer: '1/3' },
        passMark: 85,
        criteria: [{ ...changed, passExample: 'Correct', failExample: 'Incorrect' }],
      },
    },
  ]);
});

test('a private draft blocks replacing it with a version, and stale edits and saves make no writes', async () => {
  let current = draft;
  const writes: unknown[] = [];
  const run = await connect((method, path, body) => {
    if (method !== 'GET') writes.push(body);
    return Promise.resolve(
      path === draftPath ? current : { taskId, versionId, hasMyDraft: true, ...content },
    );
  });
  const before = revision.parse(await run('get_rubric', { taskId }));
  current = { ...draft, content: { ...content, startingFiles: [] } };
  const change = { taskId, step: 1, criteria: [criterion], passMark: 80 };
  expect(await run('set_rubric_draft', { ...change, revision: versionId }, true)).toContain(
    'private draft exists',
  );
  expect(await run('set_rubric_draft', { ...change, ...before }, true)).toContain('draft changed');
  expect(
    await run('save_task_version', { taskId, ...before, note: 'Require total.' }, true),
  ).toContain('draft changed');
  expect(writes).toEqual([]);
});

test('refuse duplicate criteria, fraction strings and absent steps before modifying a draft', async () => {
  const writes: unknown[] = [];
  const run = await connect((method, _path, body) => {
    if (method !== 'GET') writes.push(body);
    return Promise.resolve(draft);
  });
  const before = revision.parse(await run('get_rubric', { taskId }));
  const edit = { taskId, ...before, step: 1, criteria: [criterion], passMark: 80 };
  await run('set_rubric_draft', { ...edit, criteria: [criterion, criterion] }, true);
  await run('set_rubric_draft', { ...edit, criteria: [{ ...criterion, weight: '1/3' }] }, true);
  await run('set_rubric_draft', { ...edit, step: 3 }, true);
  expect(writes).toEqual([]);
});

test('find a saved version or private draft within the selected Task set', async () => {
  const taskSetId = '00000000-0000-4000-8000-000000000003';
  const set = { id: taskSetId, name: 'Bills', taskIds: [taskId] };
  const task = {
    taskId,
    taskSetId,
    versionId,
    key: 'BILL',
    name: 'Total',
    number: 1,
    hasMyDraft: true,
    state: 'draft',
    graderTypes: ['rubric'],
  };
  const run = await connect((method, path) => {
    if (method === 'GET' && path === '/task-sets') return Promise.resolve([set]);
    if (method === 'GET' && path === '/tasks?taskSetId=' + taskSetId)
      return Promise.resolve([task]);
    throw new Error('Unexpected request');
  });
  expect(await run('list_task_sets', {})).toEqual([set]);
  expect(await run('list_tasks', { taskSetId })).toEqual([task]);
});
