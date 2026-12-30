import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import {
  privateDraftSchema,
  taskVersionSchema,
  taskListSchema,
  validationSchema,
  type TaskSummary,
} from '../src/tasks/task.schema.js';
import { savedPair } from './platform.js';
import { WholePlatform } from './whole-platform.js';

let platform: WholePlatform;
let base: string;

beforeAll(async () => {
  platform = await WholePlatform.start({ TEST_TASKS: '0' });
  base = '/api/projects/' + platform.project;
  expect((await platform.admin.call('GET', base + '/tasks')).body).toEqual([]);
  const judges = z
    .array(z.object({ modelEntryId: z.string(), name: z.string() }))
    .parse((await platform.admin.call('GET', '/api/judges')).body);
  const modelEntryId = judges.find((m) => m.name === 'mistral-5-nano')?.modelEntryId;
  expect(
    (
      await platform.admin.call('PUT', '/api/model-assignments/judge', {
        modelEntryId,
        reason: 'Validate the sample replies',
      })
    ).status,
  ).toBe(200);
});
afterAll(async () => {
  await platform.stop();
});

// Author a fresh task through the same HTTP endpoints available after a clean install.
async function example(key: string, kind: 'control' | 'memory' | 'rubric') {
  const { admin } = platform;
  const created = await admin.call('POST', base + '/tasks', {
    key,
    name: 'Arithmetic ' + key,
    taskSetId: platform.project,
    reviewMode: 'none',
    tags: { focus: 'Arithmetic', measures: kind === 'memory' ? 'memory' : 'control' },
  });
  const path = base + '/tasks/' + privateDraftSchema.parse(created.body).taskId;
  const total = {
    prompt: 'Give the total of 40 and 2.',
    checks: [{ type: 'final_answer_equals', name: 'Total', expected: 'The total is 42.' }],
    answer: { finalAnswer: 'The total is 42.' },
  };
  const rubric = {
    prompt: 'Compute 40 + 2. [canned-model: judge-total]',
    criteria: [{ id: 'sum', text: 'Gives 42' }],
    answer: { finalAnswer: '42', goodReplies: ['42'], badReplies: ['41'] },
  };
  const steps =
    kind === 'rubric'
      ? [rubric]
      : kind === 'memory'
        ? [total, { ...total, session: 2, resetWorkspace: true, prompt: 'Repeat the total.' }]
        : [total];
  await admin.call('PUT', path + '/draft', { steps });
  const saved = await admin.call('POST', path + '/versions', {
    note: 'First arithmetic check',
    basedOnVersionId: null,
  });
  const { versionId } = taskVersionSchema.parse(saved.body);
  const tasks = taskListSchema.parse((await admin.call('GET', base + '/tasks')).body);
  const task = tasks.find((t) => t.versionId === versionId);
  if (!task) throw Error('Missing ' + key);
  expect(task).toMatchObject({ key, taskSetId: platform.project, agent: null });
  return task;
}

async function validate(task: TaskSummary) {
  const path = base + '/task-versions/' + task.versionId + '/validation';
  expect((await platform.admin.call('POST', path)).status).toBe(201);
  for (let n = 0; n < 480; n++) {
    const result = validationSchema.parse((await platform.admin.call('GET', path)).body);
    if (result.state === 'failed' || result.state === 'passed') return result;
    await setTimeout(250);
  }
  throw new Error('Still validating ' + task.key);
}

test.each(['control', 'memory', 'rubric'] as const)(
  '%s reference passes, untouched work fails and the judge separates example replies',
  async (kind) => {
    const task = await example('VALIDATE-' + kind, kind);
    const result = await validate(task);
    expect(result.state, task.key).toBe('passed');
    for (let step = 1; step <= task.sessionCount; step++) {
      expect(result.checks.filter((c) => c.step === step).slice(0, 2), task.key).toMatchObject([
        { name: 'reference_solution', outcome: 'passed', grade: { passed: true } },
        { name: 'untouched_workspace', outcome: 'passed', grade: { passed: false } },
      ]);
    }
    if (kind === 'rubric')
      expect(
        result.checks.filter((c) => c.step === task.sessionCount).slice(2, 4),
        task.key,
      ).toMatchObject([
        { name: 'good_replies', outcome: 'passed', judgeCalibrated: false },
        { name: 'bad_replies', outcome: 'passed', judgeCalibrated: false },
      ]);
  },
);
async function runSample(task: TaskSummary) {
  const pair = await savedPair(platform.admin, base);
  const started = await platform.admin.call('POST', base + '/trials', {
    ...pair,
    taskVersionId: task.versionId,
  });
  expect(started.status).toBe(202);
  const trial = await platform.waitForEnd(z.object({ id: z.guid() }).parse(started.body).id);
  expect(trial.config).toMatchObject(pair);
  return trial;
}
async function ready(task: TaskSummary) {
  const path = base + '/task-versions/' + task.versionId + '/ready';
  expect((await platform.admin.call('POST', path)).status).toBe(201);
}

test.each(['control', 'memory'] as const)(
  'the default harness runs a newly authored %s task to a passing grade',
  async (kind) => {
    const task = await example('RUN-' + kind, kind);
    expect((await validate(task)).state).toBe('passed');
    await ready(task);
    const trial = await runSample(task);
    expect(trial).toMatchObject({ result: 'passed', grade: { passed: true } });
    expect(trial.attempts.at(-1)?.trace.filter((e) => e.type === 'session_started')).toHaveLength(
      task.sessionCount,
    );
  },
);

test('a pass without memory warns after the cost is shown and leaves the task usable', async () => {
  const task = await example('PILOT-1', 'memory');
  const pair = await savedPair(platform.admin, base);
  const validation = base + '/task-versions/' + task.versionId + '/validation';
  const path = validation + '/memory-required';
  const { admin, engineer } = platform;
  expect((await validate(task)).checks.at(-1)).toMatchObject({
    name: 'memory_required',
    outcome: 'not_run',
  });
  expect((await engineer.call('POST', path + '/estimate', pair)).status).toBe(403);
  const estimate = await admin.call('POST', path + '/estimate', pair);
  expect(estimate.body).toMatchObject({
    memoryMode: 'off',
    count: 3,
    calls: 6,
    inputTokens: 6000,
    outputTokens: 3000,
  });
  const { estimateId } = z
    .object({ estimateId: z.string(), costUsd: z.number().nullable() })
    .parse(estimate.body);
  expect((await admin.call('POST', path, { ...pair, estimateId: 'stale' })).status).toBe(409);
  const started = await admin.call('POST', path, { ...pair, estimateId });
  const { trialIds } = z.object({ trialIds: z.array(z.string()).length(3) }).parse(started.body);
  for (const id of trialIds) {
    const trial = await platform.waitForEnd(id);
    expect(trial).toMatchObject({
      result: 'passed',
      terms: { memoryPilot: true },
      config: pair,
      harnessSettings: { memoryMode: 'off', seedMemoryVersionId: null },
      run: null,
    });
    const trace = trial.attempts.at(-1)?.trace ?? [];
    expect(trace.filter((e) => e.type === 'session_started')).toHaveLength(2);
    expect(trace.filter((e) => ['memory_loaded', 'memory_written'].includes(e.type))).toHaveLength(
      0,
    );
  }
  const after = validationSchema.parse((await admin.call('GET', validation)).body);
  expect(after.state).toBe('passed');
  const check = after.checks.find((c) => c.name === 'memory_required');
  expect(check?.outcome).toBe('warning');
  expect(check?.detail).toContain('does not test memory');
  expect(check?.trialIds).toEqual(trialIds);
  expect(check?.unfinishedTrials).toBe(0);
  await ready(task);
  expect((await runSample(task)).result).toBe('passed');
});
