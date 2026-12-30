import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { taskListSchema, validationSchema, type TaskSummary } from '../src/tasks/task.schema.js';
import { savedPair } from './platform.js';
import { WholePlatform } from './whole-platform.js';
import { createTask, saveVersion, validate, accept } from './task-authoring.js';

let platform: WholePlatform;
let base: string;

beforeAll(async () => {
  platform = await WholePlatform.start({ TEST_TASKS: '0' });
  base = '/api/projects/' + platform.project;
  expect((await platform.admin.call('GET', base + '/tasks')).body).toEqual([]);
  const judges = z
    .array(z.object({ modelEntryId: z.string(), name: z.string() }))
    .parse(await platform.admin.read('GET', '/api/judges'));
  const modelEntryId = judges.find((m) => m.name === 'mistral-5-nano')?.modelEntryId;
  await platform.admin.ok(200, 'PUT', '/api/model-assignments/judge', {
    modelEntryId,
    reason: 'Validate the sample replies',
  });
});
afterAll(() => platform.stopClean());

// Author a fresh task through the same HTTP endpoints available after a clean install.
async function example(key: string, kind: 'control' | 'memory' | 'rubric') {
  const { admin } = platform;
  const { task: path } = await createTask(admin, platform.project, {
    key,
    name: 'Arithmetic ' + key,
    reviewMode: 'none',
    tags: { focus: 'Arithmetic', measures: kind === 'memory' ? 'memory' : 'control' },
  });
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
  const { versionId } = await saveVersion(admin, path, { steps });
  const tasks = taskListSchema.parse(await admin.read('GET', base + '/tasks'));
  const task = tasks.find((t) => t.versionId === versionId);
  if (!task) throw Error('Missing ' + key);
  expect(task).toMatchObject({ key, taskSetId: platform.project });
  return task;
}

const versionOf = (task: TaskSummary) => base + '/task-versions/' + task.versionId;

test.each(['control', 'memory', 'rubric'] as const)(
  '%s reference passes, untouched work fails and the judge separates example replies',
  async (kind) => {
    const task = await example('VALIDATE-' + kind, kind);
    const result = await validate(platform, versionOf(task));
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
  const started = await platform.admin.ok(202, 'POST', base + '/trials', {
    ...pair,
    taskVersionId: task.versionId,
  });
  const trial = await platform.waitForEnd(z.object({ id: z.guid() }).parse(started).id);
  expect(trial.config).toMatchObject(pair);
  return trial;
}
test.each(['control', 'memory'] as const)(
  'the default harness runs a newly authored %s task to a passing grade',
  async (kind) => {
    const task = await example('RUN-' + kind, kind);
    await accept(platform, versionOf(task));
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
  const validation = versionOf(task) + '/validation';
  const path = validation + '/memory-required';
  const { admin, engineer } = platform;
  expect((await validate(platform, versionOf(task))).checks.at(-1)).toMatchObject({
    name: 'memory_required',
    outcome: 'not_run',
  });
  await engineer.ok(403, 'POST', path + '/estimate', pair);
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
  await admin.ok(409, 'POST', path, { ...pair, estimateId: 'stale' });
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
  const after = validationSchema.parse(await admin.read('GET', validation));
  expect(after.state).toBe('passed');
  const check = after.checks.find((c) => c.name === 'memory_required');
  expect(check?.outcome).toBe('warning');
  expect(check?.detail).toContain('does not test memory');
  expect(check?.trialIds).toEqual(trialIds);
  expect(check?.unfinishedTrials).toBe(0);
  await platform.admin.ok(201, 'POST', versionOf(task) + '/ready');
  expect((await runSample(task)).result).toBe('passed');
});
