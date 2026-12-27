import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { taskListSchema, validationSchema, type TaskSummary } from '../src/tasks/task.schema.js';
import { versionsToRun } from './platform.js';
import { WholePlatform } from './whole-platform.js';

let platform: WholePlatform;
let base: string;
let tasks: TaskSummary[];
beforeAll(async () => {
  platform = await WholePlatform.start({ TEST_TASKS: '0' });
  base = '/api/projects/' + platform.project;
  tasks = taskListSchema.parse((await platform.admin.call('GET', base + '/tasks')).body);
  const judges = z
    .array(z.object({ modelEntryId: z.string(), name: z.string() }))
    .parse((await platform.admin.call('GET', '/api/judges')).body);
  const modelEntryId = judges.find((m) => m.name === 'deepseek-v4-pro')?.modelEntryId;
  expect(
    (await platform.admin.call('PUT', '/api/model-assignments/judge', { modelEntryId })).status,
  ).toBe(200);
});
afterAll(async () => {
  await platform.stop();
});

function sample(key: string) {
  const task = tasks.find((t) => t.key === key);
  if (!task) throw new Error('Missing ' + key);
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

test('every reference passes, untouched work fails and the canned judge separates the examples', async () => {
  expect(tasks).toHaveLength(32);
  for (const task of tasks) {
    const result = await validate(task);
    expect(result.state, task.key).toBe('passed');
    expect(result.checks.slice(0, 2), task.key).toMatchObject([
      { name: 'reference_solution', outcome: 'passed', grade: { passed: true } },
      { name: 'untouched_workspace', outcome: 'passed', grade: { passed: false } },
    ]);
    if (task.graderTypes.includes('rubric'))
      expect(result.checks.slice(2, 4), task.key).toMatchObject([
        { name: 'good_replies', outcome: 'passed', judgeCalibrated: false },
        { name: 'bad_replies', outcome: 'passed', judgeCalibrated: false },
      ]);
  }
});
test.each(['COD-01', 'BUS-01', 'FIL-05', 'MIX-07'])(
  'Hermes runs %s to a passing grade',
  async (key) => {
    const task = sample(key);
    const trial = await platform.runTrial(task.name, 'House config');
    expect(trial).toMatchObject({ result: 'passed', grade: { passed: true } });
    expect(trial.attempts.at(-1)?.trace.filter((e) => e.type === 'session_started')).toHaveLength(
      task.sessionCount,
    );
  },
);
