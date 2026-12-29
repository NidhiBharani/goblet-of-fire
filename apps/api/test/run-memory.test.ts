import { expect, test } from 'vitest';
import { z } from 'zod';
import { profileListSchema } from '../src/profiles/profile.schema.js';
import { configVersionListSchema } from '../src/configs/config.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { lastAttempt } from './trial-answers.js';
import { platform, start, follow, readTrials, timesOf, readValidity } from './run-fixture.js';

const recall = 'What is the reference? [canned-model: recall-reference]';
const checks = [{ type: 'final_answer_equals' as const, name: 'Recalled', expected: 'Blue.' }];

function addMemoryTask(harness: string) {
  return platform.addTask({
    steps: [
      {
        prompt: 'Reference is blue. [canned-model: ' + harness + '-save-reference]',
        answer: { finalAnswer: 'Saved.' },
        checks: [{ type: 'final_answer_equals', name: 'Saved', expected: 'Saved.' }],
      },
      {
        prompt: recall,
        session: 2,
        resetWorkspace: true,
        answer: { finalAnswer: 'Blue.' },
        checks,
      },
    ],
  });
}

// All state is created through this file's own API. The configs and task
// versions are immutable. Shared memory belongs to one experiment.
async function prepareMemory() {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const house = configVersionListSchema
    .parse((await admin.call('GET', root + '/config-versions')).body)
    .find((v) => v.name === 'House config');
  if (!house) throw new Error('Missing House config');
  const reason = 'Check memory across sessions';
  const make = async (path: string, body: Record<string, unknown>) => {
    const answer = await admin.call('POST', root + '/' + path, { ...body, reason });
    expect(answer.status).toBe(201);
    return z.object({ versionId: z.string() }).parse(answer.body).versionId;
  };
  const seedMemoryVersionId = await make('seed-memories', {
    name: 'Blue',
    text: 'Reference is blue.',
  });
  const skill = await make('skills', {
    files: [
      {
        path: 'SKILL.md',
        content: '---\nname: check-orders\ndescription: Check orders.\n---\nRead the file.',
      },
    ],
  });
  const profileVersionId = await make('profiles', {
    skillVersionIds: [skill],
    harnessName: house.harness.name,
    name: 'Reference',
    instructions: 'Check the reference.',
    seedMemoryVersionId,
  });
  const config = async (
    name: string,
    memoryMode: string,
    stepBudget = 30,
    version = profileVersionId,
  ) =>
    make('configs', {
      name,
      harnessBuildId: house.harnessBuildId,
      modelEntryId: house.modelEntryId,
      settings: {
        memoryMode,
        stepBudget,
        profiles: { mode: 'named', profileVersionId: version },
      },
    });
  await config('Seeded', 'on_from_seed');
  await config('Disabled', 'off');
  const initial = await make('seed-memories', { name: 'Initial', text: 'Customer reference.' });
  const sharedProfile = await make('profiles', {
    harnessName: house.harness.name,
    name: 'Shared notes',
    instructions: 'Check the reference.',
    seedMemoryVersionId: initial,
  });
  await config('Across trials', 'shared', 30, sharedProfile);
  await config('Two calls', 'on', 2);
  const recallTask = await platform.addTask({ question: recall, checks });
  const task = await addMemoryTask(house.harness.name);
  const memory = (trial: TrialAnswer) =>
    lastAttempt(trial).trace.filter(
      (e) => e.type.startsWith('memory_') && e['source'] === 'MEMORY.md',
    );
  return {
    admin,
    house,
    make,
    config,
    profileVersionId,
    seedMemoryVersionId,
    recallTask,
    task,
    memory,
  };
}
let prepared: ReturnType<typeof prepareMemory> | undefined;
function memoryPlan() {
  return (prepared ??= prepareMemory());
}

test('linked sessions grade both steps and respect the shared step budget', async () => {
  const { task, memory } = await memoryPlan();
  expect((await platform.readTask(task)).steps).toMatchObject([
    { session: 1 },
    { session: 2, prompt: recall, resetWorkspace: true },
  ]);
  const trial = await platform.runTrial(task, 'House config');
  expect(trial.result).toBe('passed');
  expect(trial.grade?.assessments).toMatchObject([
    { step: 1, grade: { passed: true, checks: [{ name: 'Saved' }] } },
    { step: 2, grade: { passed: true, checks: [{ name: 'Recalled' }] } },
  ]);
  expect(memory(trial)).toMatchObject([
    { type: 'memory_loaded', session: 1, text: '' },
    { type: 'memory_written', session: 1, before: null, after: 'Reference is blue.' },
    { type: 'memory_loaded', session: 2, text: 'Reference is blue.' },
  ]);
  expect((await platform.runTrial(task, 'Two calls')).result).toBe('failed_out_of_budget');
});

test('seeded, disabled and isolated memory respect the selected profile', async () => {
  const { house, recallTask, memory, make, config, seedMemoryVersionId } = await memoryPlan();
  const plain = await platform.runTrial(recallTask, 'House config');
  expect(plain.result).toBe('failed_wrong_result');
  expect(plain.profile).toBeNull();
  expect(memory(plain)).toMatchObject([{ text: '' }]);
  expect(JSON.stringify(lastAttempt(plain).trace)).not.toContain('check-orders');
  const seeded = await platform.runTrial(recallTask, 'Seeded');
  expect(seeded.result).toBe('passed');
  expect(memory(seeded)).toMatchObject([{ text: 'Reference is blue.' }]);
  const off = await platform.runTrial(recallTask, 'Disabled');
  expect(memory(off)).toEqual([]);
  expect(lastAttempt(off).output?.finalAnswer).toBe('Unknown.');
  const other = await make('profiles', {
    harnessName: house.harness.name,
    name: 'Other instructions',
    instructions: 'Check the label.',
    seedMemoryVersionId,
  });
  await config('Other profile', 'on_from_seed', 30, other);
  const changed = await platform.runTrial(recallTask, 'Other profile');
  expect(
    lastAttempt(seeded).trace.some((e) => String(e['text']).includes('Check the reference.')),
  ).toBe(true);
  expect(
    lastAttempt(changed).trace.some((e) => String(e['text']).includes('Check the label.')),
  ).toBe(true);
});

test('standalone retries start from the pinned instructions, skills and seed after a profile edit', async () => {
  const { admin, house, profileVersionId, make } = await memoryPlan();
  const profiles = await admin.call('GET', '/api/projects/' + platform.project + '/profiles');
  const original = profileListSchema
    .parse(profiles.body)
    .find((p) => p.versionId === profileVersionId);
  if (!original) throw new Error('Missing pinned profile');
  await make('profiles/' + original.id + '/versions', { instructions: 'Use the new policy.' });
  const fault = await platform.addTask({
    question: '[canned-model: ' + house.harness.name + '-save-fault]',
    checks,
  });
  const trial = await platform.runTrial(fault, 'Seeded');
  expect(trial.profile).toEqual({ name: 'Reference', versionId: profileVersionId, number: 1 });
  expect(trial.attempts).toHaveLength(4);
  for (const { trace } of trial.attempts) {
    expect(trace.find((e) => e.type === 'memory_loaded')).toMatchObject({
      text: 'Reference is blue.',
    });
    expect(trace.find((e) => e.type === 'memory_written')?.['after']).toContain('Attempt only.');
    expect(trace.some((e) => String(e['text']).includes('Check the reference.'))).toBe(true);
    expect(trace.find((e) => e.type === 'skill_offered')?.['skills']).toContainEqual({
      name: 'check-orders',
      version: '1',
    });
  }
});

test('shared memory follows completed trials in run order and prevents a verdict', async () => {
  const { task, memory, admin } = await memoryPlan();
  const address = await start({
    baseline: 'Across trials',
    compared: ['House config'],
    main: [task],
    trialsPerTask: { main: 2, other: 1 },
  });
  await follow(address);
  const completed = await readTrials(address);
  const shared = completed.filter((t) => t.config.name === 'Across trials');
  const [first, second] = shared;
  if (!first || !second) throw new Error('Missing repeated trials');
  expect(timesOf(second).from).toBeGreaterThanOrEqual(timesOf(first).to);
  expect(memory(first)[0]?.['text']).toBe('Customer reference.');
  expect(memory(second)[0]?.['text']).toContain('Reference is blue.');
  expect(memory(second)[0]?.['text']).toBe(memory(first).at(-1)?.['text']);
  await expect
    .poll(async () => (await admin.call('GET', address + '/results')).body, { timeout: 30000 })
    .toMatchObject({
      countedAsFailures: {
        comparisons: [
          {
            verdict: 'no_verdict',
            stopped_by: [{ rule: 'shared_memory' }, { rule: 'too_few_main_tasks' }],
          },
        ],
      },
    });
  for (const isolated of completed.filter((t) => t.config.name === 'House config'))
    expect(memory(isolated)[0]?.['text']).toBe('');
});

test('a failed attempt never changes shared memory for a retry', async () => {
  const { house } = await memoryPlan();
  const fault = await platform.addTask({
    question: '[canned-model: ' + house.harness.name + '-save-fault]',
    checks,
  });
  const retry = await start({
    baseline: 'Across trials',
    compared: ['House config'],
    main: [fault],
  });
  expect((await follow(retry)).at(-1)?.state).toBe('completed');
  const retried = (await readTrials(retry)).find((t) => t.config.name === 'Across trials');
  expect(
    retried?.attempts,
    JSON.stringify(
      retried?.attempts.map((a) => ({
        ending: a.ending,
        reason: a.reason,
        events: a.trace.map((e) => e.type),
      })),
    ),
  ).toHaveLength(4);
  for (const attempt of retried?.attempts ?? []) {
    expect(attempt.trace.find((e) => e.type === 'memory_loaded')).toMatchObject({
      text: 'Customer reference.',
    });
    expect(attempt.trace.find((e) => e.type === 'memory_written')?.['after']).toContain(
      'Attempt only.',
    );
  }
});
test('memory and the step budget are checked by what each harness loaded and where it was stopped', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const house = configVersionListSchema
    .parse((await admin.call('GET', root + '/config-versions')).body)
    .find((v) => v.name === 'House config');
  if (!house) throw new Error('Missing House config');
  const make = async (path: string, body: Record<string, unknown>) => {
    const answer = await admin.call('POST', root + '/' + path, { ...body, reason: 'Evidence' });
    expect(answer.status).toBe(201);
    return z.object({ versionId: z.string() }).parse(answer.body).versionId;
  };
  const seedMemoryVersionId = await make('seed-memories', { name: 'Red', text: 'Orders are red.' });
  const profileVersionId = await make('profiles', {
    harnessName: house.harness.name,
    name: 'Evidence',
    instructions: 'Check the reference.',
    seedMemoryVersionId,
  });
  for (const [name, memoryMode, stepBudget] of [
    ['Evidence seeded', 'on_from_seed', 30],
    ['Evidence off', 'off', 30],
    ['Evidence two calls', 'on', 2],
  ])
    await make('configs', {
      name,
      harnessBuildId: house.harnessBuildId,
      modelEntryId: house.modelEntryId,
      settings: { memoryMode, stepBudget, profiles: { mode: 'named', profileVersionId } },
    });
  const task = await addMemoryTask(house.harness.name);
  const checked = await start({
    baseline: 'Evidence seeded',
    compared: ['Evidence off', 'Evidence two calls'],
    main: [task],
  });
  await follow(checked);
  const { settings } = await readValidity(checked);
  expect(settings).toMatchObject({ scored: 3, matching: 3, modelUnchecked: 0, withoutEvidence: 0 });
  const memoryOf = settings?.configs.map((one) => one.settings.find((s) => s.setting === 'memory'));
  expect(memoryOf).toEqual([
    {
      setting: 'memory',
      requested: 'on_from_seed',
      applied: [{ value: 'text', trials: 1, matches: true }],
    },
    { setting: 'memory', requested: 'off', applied: [{ value: 'none', trials: 1, matches: true }] },
    { setting: 'memory', requested: 'on', applied: [{ value: 'empty', trials: 1, matches: true }] },
  ]);
  const stopped = settings?.configs[2];
  expect(stopped).toMatchObject({ mostSteps: 2, fewerStepsInTasks: false, differing: [] });
  expect(stopped?.settings).toContainEqual({
    setting: 'step_budget',
    requested: 2,
    applied: [{ value: 2, trials: 1, matches: true }],
  });
  expect(settings?.configs[0]?.settings).toContainEqual({
    setting: 'step_budget',
    requested: 30,
    applied: [],
  });
});
