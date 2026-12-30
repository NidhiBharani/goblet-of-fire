import { readHarnesses } from '../src/setup/harness-folder.js';
import { modelSchema } from '../src/models/models.schema.js';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import {
  harnessBuildListSchema,
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
} from '../src/configs/config.schema.js';
import { Database } from '../src/database/database.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import {
  harnessesFolder,
  newPassword,
  Platform,
  usePasswordLink,
  Visitor,
  type TestConfig,
} from './platform.js';

const testPassword = newPassword();
const idSchema = z.object({ id: z.string() });
const anyId: unknown = expect.any(String);

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
/** The address of the project the Engineer has a role in. */
let project: string;
let otherProject: string;
/** The published task versions by name. */
let tasks: Map<string, string>;
let taskSetVersionId: string;

beforeAll(async () => {
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: testPassword, TEST_TASKS: '1' });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', testPassword);
  project = `/api/projects/${await projectNamed('Sample project')}`;
  otherProject = `/api/projects/${await projectNamed('Other project')}`;
  await addConfigs();
  const versions = await admin.call(
    'GET',
    project + '/task-sets/' + (project.split('/').at(-1) ?? '') + '/versions',
  );
  taskSetVersionId = idSchema.array().parse(versions.body)[0]?.id ?? '';
  tasks = await versionsOf(project, 'task-versions?taskSetVersionId=' + taskSetVersionId);
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function projectNamed(name: string): Promise<string> {
  const { body } = await admin.call('GET', '/api/session');
  const { projects } = z
    .object({ projects: z.array(z.object({ id: z.string(), name: z.string() })) })
    .parse(body);
  return projects.find((found) => found.name === name)?.id ?? '';
}

const versions = z.array(z.object({ versionId: z.string(), name: z.string() }));

async function versionsOf(inProject: string, kind: string) {
  const { body } = await admin.call('GET', `${inProject}/${kind}`);
  return new Map(versions.parse(body).map(({ name, versionId }) => [name, versionId]));
}

const allSettings = ['All settings', 'All settings'] as const;
const otherHarness = ['House model', 'Other harness'] as const;

/** Configs beside those of setup, each different from them in a known way. */
async function addConfigs(): Promise<void> {
  const read = async (path: string) => (await admin.call('GET', path)).body;
  const make = async (kind: string, body: object) => {
    const path = `${project}/${kind}-configs`;
    const { status } = await admin.call('POST', path, { ...body, reason: 'Made for a test' });
    expect(status).toBe(201);
  };
  const model = await houseModel();
  const harness = harnessConfigVersionSchema
    .array()
    .parse(await read(project + '/harness-configs'))
    .find(({ name }) => name === 'House harness');
  const other = harnessBuildListSchema
    .parse(await read('/api/harness-builds'))
    .find(({ name }) => name !== harness?.harness.name);
  if (!harness || !other) throw new Error('Missing two harnesses');
  await make('model', {
    name: 'All settings',
    modelEntryVersionId: model.modelEntryVersionId,
    settings: { temperature: 0.6, thinkingEffort: 'none', maxOutputTokens: 1_000 },
  });
  await make('harness', {
    name: 'All settings',
    harnessBuildId: harness.harnessBuildId,
    settings: { memoryMode: 'on', stepBudget: 10, tokenBudget: 1_000 },
  });
  await make('harness', {
    name: 'Other harness',
    harnessBuildId: other.id,
    settings: { memoryMode: 'off' },
  });
}

async function houseModel() {
  const { body } = await admin.call('GET', project + '/model-configs');
  const model = modelConfigVersionSchema
    .array()
    .parse(body)
    .find(({ name }) => name === 'House model');
  if (!model) throw new Error('Missing House model');
  return model;
}

function idOf(found: Map<string, string>, name: string): string {
  const id = found.get(name);
  if (id === undefined) throw new Error(`There is no "${name}"`);
  return id;
}

const task = (name: string) => idOf(tasks, name);

/** A plan of one main task and one other, before its matrix, with what a test changes. */
function planWith(changes: object = {}) {
  return {
    baselineId: null,
    compared: [],
    hypothesis: 'Twenty steps are enough.',
    taskSetVersionId,
    tasks: [
      { taskVersionId: task('Order total'), main: true },
      { taskVersionId: task('Wrong answer'), main: false },
    ],
    trialsPerTask: { main: 5, other: 2 },
    ...changes,
  };
}

/** Makes the same draft with a matrix, against House config. */
function comparing(compared: TestConfig[], name: string, changes: Partial<NamedPlan> = {}) {
  return makeDraft(
    engineer,
    project.split('/').at(-1) ?? '',
    {
      compared,
      main: ['Order total'],
      other: ['Wrong answer'],
      trialsPerTask: { main: 5, other: 2 },
      ...changes,
    },
    name,
  );
}

/** Makes a draft and returns its address. */
async function newDraft(who: Visitor, name: string, inProject = project): Promise<string> {
  const { status, body } = await who.call('POST', `${inProject}/experiments`, { name });
  expect(status).toBe(201);
  return `${inProject}/experiments/${idSchema.parse(body).id}`;
}

test('a project has no experiments until someone makes one, and then lists it with its status and owner', async () => {
  expect((await engineer.call('GET', `${project}/experiments`)).body).toEqual([]);

  await newDraft(engineer, 'Fewer steps');
  await newDraft(admin, 'Elsewhere', otherProject);

  expect((await admin.call('GET', `${project}/experiments`)).body).toEqual([
    {
      id: anyId,
      name: 'Fewer steps',
      state: 'draft',
      variable: null,
      owner: { id: anyId, name: 'Engineer' },
      overLimits: [],
      costUsd: 0,
      endedAt: null,
      mainTasks: 0,
      awaitingDiagnosis: 0,
      leftOut: false,
      verdicts: [],
      createdBy: { id: anyId, name: 'Engineer' },
    },
  ]);
});

test('name or variable search combines with owner and status, and clearing returns all matches', async () => {
  const list = project + '/experiments';
  const address = await newDraft(engineer, 'Needle in hay');
  const { body } = await engineer.call('PUT', address, {
    name: 'Needle in hay',
    plan: planWith({ presets: ['model comparison'] }),
  });
  const { owner } = z.object({ owner: z.object({ id: z.string() }) }).parse(body);
  await newDraft(admin, 'Needle elsewhere');
  const query = '?status=draft&ownerId=' + owner.id + '&search=';
  const matches = await admin.call('GET', list + query + 'NEEDLE');
  expect(matches.body).toMatchObject([{ name: 'Needle in hay', variable: 'Model' }]);
  expect(await admin.call('GET', list + query + 'model')).toEqual(matches);
  expect((await admin.call('GET', list + query + 'absent%25')).body).toEqual([]);
  expect((await admin.call('GET', list + '?status=completed&search=needle')).body).toEqual([]);
  expect(z.array(z.unknown()).parse((await admin.call('GET', list)).body).length).toBeGreaterThan(
    1,
  );
  expect((await engineer.call('GET', otherProject + '/experiments')).status).toBe(403);
});
test('manual comparisons name a single setting or several on the searchable list', async () => {
  const name = 'Manual steps';
  for (const [other, variable] of [
    ['Fewer steps', 'Step budget'],
    ['Second model and build', 'Several'],
  ] as const) {
    await comparing([other], name);
    const found = await engineer.call(
      'GET',
      project + '/experiments?search=' + encodeURIComponent(variable),
    );
    expect(found.body).toContainEqual(expect.objectContaining({ name, variable }));
  }
});

test('a draft is saved whole, and read back as it was saved', async () => {
  const draft = await newDraft(engineer, 'Steps');
  expect((await engineer.call('GET', draft)).body).toMatchObject({
    name: 'Steps',
    state: 'draft',
    owner: { name: 'Engineer' },
    // The Settings sheet's number of trials per task, and nothing chosen for the person.
    plan: { baselineId: null, compared: [], tasks: [], trialsPerTask: { main: 5, other: 5 } },
  });

  const saved = await engineer.call('PUT', draft, { name: 'Step budget', plan: planWith() });

  expect(saved).toMatchObject({ status: 200, body: { name: 'Step budget', plan: planWith() } });
  expect(await admin.call('GET', draft)).toEqual(saved);
});

test('only its owner or an admin changes a draft, which includes its hypothesis', async () => {
  const admins = await newDraft(admin, 'Of the admin');
  const engineers = await newDraft(engineer, 'Of the engineer');
  const change = { name: 'Changed', plan: planWith() };

  // Setting up any experiment is the Engineer's, but the hypothesis only of their own.
  expect(await engineer.call('PUT', admins, change)).toMatchObject({
    status: 403,
    body: {
      permission: 'report.edit',
      message: 'Only the owner or an admin can do this.',
    },
  });
  expect((await engineer.call('GET', admins)).body).toMatchObject({ name: 'Of the admin' });
  expect((await admin.call('PUT', engineers, change)).status).toBe(200);
  // Who changes it does not become its owner.
  expect((await engineer.call('GET', engineers)).body).toMatchObject({
    name: 'Changed',
    owner: { name: 'Engineer' },
  });
});

test('an experiment that is not in the project is neither read nor changed', async () => {
  const elsewhere = await newDraft(admin, 'Elsewhere', otherProject);
  const change = { name: 'Changed', plan: planWith() };
  const ids = [
    elsewhere.split('/').at(-1) ?? '',
    'not-an-id',
    '00000000-0000-7000-8000-000000000000',
  ];
  for (const id of ids) {
    const address = `${project}/experiments/${id}`;
    expect((await engineer.call('GET', address)).status, id).toBe(404);
    expect((await engineer.call('PUT', address, change)).status, id).toBe(403);
    expect((await admin.call('PUT', address, change)).status, id).toBe(404);
  }
  expect((await engineer.call('GET', elsewhere)).status).toBe(403);
  expect(await engineer.call('PUT', elsewhere, change)).toMatchObject({
    status: 403,
    body: { permission: 'experiment.run' },
  });
});

/** What saving a plan with these changes is refused with, after which the draft is as it was. */
async function refusalOf(changes: object): Promise<string> {
  const draft = await newDraft(engineer, 'Refused');
  const before = await engineer.call('GET', draft);
  const { status, body } = await engineer.call('PUT', draft, {
    name: 'Refused',
    plan: planWith(changes),
  });
  expect(status).toBe(400);
  expect(await engineer.call('GET', draft)).toEqual(before);
  const messages = z.union([z.string(), z.array(z.string())]);
  return [z.object({ message: messages }).parse(body).message].flat().join('\n');
}

test('a draft keeps the configs and comparisons of its matrix', async () => {
  const address = await comparing(['Fewer steps', 'Second model'], 'Settled');
  const { name, plan } = await readExperiment(engineer, address);
  const [first, second] = plan.compared;
  if (!first || !second || !plan.baselineId) throw new Error('Missing planned configs');
  const pair = { referenceId: first.configVersionId, configVersionId: second.configVersionId };
  for (const changes of [
    { baselineId: null },
    { baselineId: first.configVersionId },
    { compared: [first] },
    { compared: [second, first] },
    { compared: [first, first] },
    { comparisons: [pair] },
  ]) {
    expect(
      await engineer.call('PUT', address, { name, plan: { ...plan, ...changes } }),
    ).toMatchObject({
      status: 400,
      body: {
        message: 'Use the experiment matrix to change selected cells or comparisons.',
      },
    });
  }
  const compared = [first, { ...second, label: 'Mistral' }];
  expect(
    (await engineer.call('PUT', address, { name, plan: { ...plan, compared } })).body,
  ).toMatchObject({ plan: { baselineId: plan.baselineId, compared } });
});

test('a task or publication of another project is refused', async () => {
  const theirTasks = await versionsOf(otherProject, 'tasks');

  expect(
    await refusalOf({ tasks: [{ taskVersionId: idOf(theirTasks, 'Order total'), main: true }] }),
  ).toBe('The plan names a task version that this project does not have.');
  const other = await newDraft(admin, 'Their plan', otherProject);
  const { plan } = await readExperiment(admin, other);
  expect(await refusalOf({ taskSetVersionId: plan.taskSetVersionId, tasks: [] })).toBe(
    'Choose tasks from the named task set version.',
  );
});

test('an archived publication stays readable but cannot supply a new plan', async () => {
  const id = z.object({ id: z.guid() });
  const { body } = await admin.call('POST', project + '/task-sets', { name: 'Retired' });
  const set = id.parse(body).id;
  const taskVersionId = idOf(tasks, 'Order total');
  // Publishing needs a reviewed task, so this goes past the API: see Test seams in docs/agents/workflow.md.
  const database = new Database(platform.settings());
  const published = await database.taskSetVersion.create({
    data: { setId: set, number: 1, note: 'First', taskVersionIds: [taskVersionId] },
  });
  await database.$disconnect();
  const archived = await admin.call('POST', project + '/items/task_set/' + set + '/archive');
  expect(archived.status).toBe(201);

  const address = await newDraft(engineer, 'Active sets only');
  const { name, plan, taskSetChoices } = await readExperiment(engineer, address);
  expect(taskSetChoices.map((choice) => choice.id)).not.toContain(published.id);
  const chosen = { ...plan, taskSetVersionId: published.id };
  expect((await engineer.call('PUT', address, { name, plan: chosen })).status).toBe(400);
  expect(
    (await engineer.call('GET', project + '/task-sets/' + set + '/versions')).body,
  ).toMatchObject([{ id: published.id }]);
});

test('a task can only appear once in a plan', async () => {
  const main = { taskVersionId: task('Order total'), main: true };

  expect(await refusalOf({ tasks: [main, { ...main, main: false }] })).toBe(
    'Order total is in the plan twice.',
  );
});

test('a plan that is not whole or not of the right kind is refused with the reason', async () => {
  const steps = randomUUID();

  expect(await refusalOf({ trialsPerTask: { main: 0, other: 1 } })).toContain(
    'Use at least 1 trial per task',
  );
  expect(await refusalOf({ trialsPerTask: { main: 1, other: 1.5 } })).toContain(
    'Use a whole number of trials',
  );
  expect(await refusalOf({ compared: [{ configVersionId: steps, label: ' ' }] })).toContain(
    'Give every compared config a label',
  );
  // One pair of trial counts holds for every config, so there is nowhere to give one its own.
  expect(
    await refusalOf({ compared: [{ configVersionId: steps, label: 'More', trialsPerTask: 9 }] }),
  ).toContain('trialsPerTask');
  // PostgreSQL cannot hold either.
  for (const text of ['null \0', 'half \ud83d']) {
    expect(await refusalOf({ hypothesis: text })).toContain('Remove the unreadable character');
  }
});

/** What the platform says of a plan once it is saved. */
async function reviewOf(changes: object, compared: TestConfig[] = ['Fewer steps']) {
  const address = await comparing(compared, 'Reviewed');
  const { name, plan } = await readExperiment(engineer, address);
  const { status } = await engineer.call('PUT', address, { name, plan: { ...plan, ...changes } });
  expect(status).toBe(200);
  const { review } = await readExperiment(engineer, address);
  const named = (state: string) =>
    review.readiness.filter((item) => item.state === state).map(({ text }) => text);
  return { ...review, missing: named('missing'), warnings: named('warning') };
}

/** The first tasks of the project, of which the first few are main tasks. */
function someTasks(count: number, mainCount: number) {
  const ids = [...tasks.values()].slice(0, count);
  expect(ids).toHaveLength(count);
  return ids.map((taskVersionId, index) => ({ taskVersionId, main: index < mainCount }));
}

test('the total is tasks x configs x trials, with main and other tasks at their own number', async () => {
  const compared: TestConfig[] = ['Fewer steps', 'Second model'];

  // 3 configs x (2 main tasks x 5 trials + 1 other task x 2 trials) = 36.
  expect(await reviewOf({ tasks: someTasks(3, 2) }, compared)).toMatchObject({ trialCount: 36 });
  // The storyboard's plan: 12 main tasks and 12 others, 4 configs, 5 trials each, is 480.
  expect(
    await reviewOf({ tasks: someTasks(24, 12), trialsPerTask: { main: 5, other: 5 } }, [
      ...compared,
      'Second build',
    ]),
  ).toMatchObject({ trialCount: 480 });
  expect(await reviewOf({ tasks: [] })).toMatchObject({ trialCount: 0 });
});

test('what is missing before a start is named, one by one', async () => {
  const whole = await reviewOf({ tasks: someTasks(12, 10) });
  expect(whole).toMatchObject({ ready: true, missing: [], warnings: [] });

  const lacking: [object, string, TestConfig[]?][] = [
    [{ hypothesis: ' ' }, 'No hypothesis'],
    [{}, 'No config to compare with the baseline', []],
    [{ tasks: someTasks(12, 0) }, 'No main task'],
  ];
  for (const [changes, text, compared] of lacking) {
    const review = await reviewOf({ tasks: someTasks(12, 10), ...changes }, compared);
    expect(review).toMatchObject({ ready: false, missing: [text], warnings: [] });
  }
  expect(await reviewOf({ tasks: [] })).toMatchObject({
    ready: false,
    missing: ['No task', 'No main task'],
  });
  const { review } = await readExperiment(engineer, await newDraft(engineer, 'Before its matrix'));
  expect(review).toMatchObject({ ready: false, comparisons: [] });
  expect(review.readiness).toContainEqual({ state: 'missing', text: 'No baseline' });
});

test('fewer than 10 main tasks is a warning that there will be no verdict, and no obstacle', async () => {
  expect(await reviewOf({ tasks: someTasks(12, 9) })).toMatchObject({
    ready: true,
    missing: [],
    warnings: ['9 main tasks. There will be no verdict with fewer than 10'],
  });
});

test('each compared config is shown with what it changes from the baseline', async () => {
  const settings = [
    'temperature',
    'thinkingEffort',
    'maxOutputTokens',
    'stepBudget',
    'tokenBudget',
  ];
  const expected: [TestConfig, { finding: string; differences: string[] }][] = [
    ['Fewer steps', { finding: 'one difference', differences: ['stepBudget'] }],
    ['Second build', { finding: 'one difference', differences: ['harnessVersion'] }],
    [otherHarness, { finding: 'several differences', differences: ['harness', 'memoryMode'] }],
    ['Second model', { finding: 'one difference', differences: ['model'] }],
    [allSettings, { finding: 'several differences', differences: settings }],
  ];
  for (const [compared, change] of expected)
    expect((await reviewOf({}, [compared])).comparisons).toMatchObject([change]);
});

const choices = z.array(z.looseObject({ id: z.string(), name: z.string() }));

test('the harness builds and model entries that exist can be read', async () => {
  const builds = harnessBuildListSchema.parse(
    (await engineer.call('GET', '/api/harness-builds')).body,
  );
  const expected = readHarnesses(harnessesFolder)
    .flatMap(({ manifest: { name, version, other_versions } }) =>
      [version, ...(other_versions ?? [])].map((release) => ({ name, version: release })),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.version.localeCompare(b.version, 'en', { numeric: true }),
    );
  expect(builds.map(({ name, version }) => ({ name, version }))).toEqual(expected);
  const entries = choices.parse((await engineer.call('GET', '/api/model-entries')).body);
  expect(entries.map(({ name }) => name)).toEqual(['gpt-6-luna', 'mistral-5-nano']);
});

const settingsAnswer = z.object({
  settings: z.record(z.string(), z.unknown()),
  overrides: z.array(z.unknown()),
  limitations: z.array(z.string()),
});

/** The settings of an experiment as its own answer gives them. */
async function settingsOf(draft: string) {
  const { body } = await engineer.call('GET', draft);
  return settingsAnswer.parse(z.object({ review: z.unknown() }).parse(body).review);
}

const platformDefault = <T>(value: T) => ({
  value,
  source: 'platform default',
  reset: { value, source: 'platform default' },
});

/** The defaults of the Settings sheet (docs/prd/settings.md), before any tasks are selected. */
const defaults = {
  rubricPassMark: platformDefault(null),
  judgeModelEntryId: platformDefault(null),
  traceDetail: platformDefault('full'),
  retainedFiles: platformDefault('every_changed_file'),
  suggestFailureCauses: platformDefault(false),
  tasksUsed: platformDefault([]),
  trialsPerMainTask: platformDefault(5),
  trialsPerOtherTask: platformDefault(5),
  concurrentTrials: platformDefault(4),
  platformFaultRetries: platformDefault(3),
  timeLimitMinutes: platformDefault(10),
  processors: platformDefault(2),
  memoryGb: platformDefault(4),
  diskGb: platformDefault(10),
  addresses: platformDefault([]),
  spendingCap: platformDefault(null),
  confidenceLevel: platformDefault(95),
  minimumDifference: platformDefault(null),
  maximumUnscored: platformDefault(5),
  groupBy: platformDefault('measure'),
};

test('each setting of a new experiment is the platform default, and says so', async () => {
  const draft = await newDraft(engineer, 'Untouched');

  expect(await settingsOf(draft)).toEqual({ settings: defaults, overrides: [], limitations: [] });
});

const ownValue = <T>(value: T, reset: T) => ({
  value,
  source: 'this experiment',
  reset: { value: reset, source: 'platform default' },
});

/** The storyboard's defaults, each changed. */
const tuned = {
  trialsPerTask: { main: 8, other: 2 },
  execution: { concurrentTrials: 2 },
  analysis: { confidenceLevel: 90, minimumDifference: 3, maximumUnscored: 10, groupBy: 'grader' },
};

test('a setting that is changed is changed for its experiment only', async () => {
  const other = await newDraft(engineer, 'Other');
  const draft = await newDraft(engineer, 'Tuned');
  await engineer.call('PUT', draft, { name: 'Tuned', plan: planWith(tuned) });

  const { settings } = await settingsOf(draft);
  expect(settings).toEqual({
    ...defaults,
    tasksUsed: ownValue([task('Order total'), task('Wrong answer')], [...tasks.values()]),
    trialsPerMainTask: ownValue(8, 5),
    trialsPerOtherTask: ownValue(2, 5),
    concurrentTrials: ownValue(2, 4),
    spendingCap: platformDefault(null),
    confidenceLevel: ownValue(90, 95),
    minimumDifference: ownValue(3, null),
    maximumUnscored: ownValue(10, 5),
    groupBy: ownValue('grader', 'measure'),
  });
  expect((await settingsOf(other)).settings).toEqual(defaults);
  const later = await newDraft(engineer, 'Later');
  expect((await settingsOf(later)).settings).toEqual(defaults);
});

test('a setting put back to the value of its reset has the source of the level above', async () => {
  const draft = await newDraft(engineer, 'Reset');
  const allTasks = [...tasks.values()].map((taskVersionId) => ({ taskVersionId, main: false }));
  const save = async (changes: object) => {
    const { status } = await engineer.call('PUT', draft, {
      name: 'Reset',
      plan: planWith({ ...tuned, tasks: allTasks, ...changes }),
    });
    expect(status).toBe(200);
    return (await settingsOf(draft)).settings;
  };

  expect(await save({ analysis: { ...tuned.analysis, confidenceLevel: 95 } })).toMatchObject({
    confidenceLevel: platformDefault(95),
    minimumDifference: ownValue(3, null),
    tasksUsed: platformDefault([...tasks.values()]),
  });
  const { analysis } = z
    .object({ plan: z.object({ analysis: z.unknown() }) })
    .parse((await engineer.call('GET', await newDraft(engineer, 'New'))).body).plan;
  expect(await save({ analysis, trialsPerTask: { main: 5, other: 5 }, execution: {} })).toEqual({
    ...defaults,
    tasksUsed: platformDefault([...tasks.values()]),
  });
});

test('the rubric pass mark can be reset without project defaults', async () => {
  const draft = await newDraft(engineer, 'Mark');
  await engineer.call('PUT', draft, {
    name: 'Mark',
    plan: planWith({ analysis: { rubricPassMark: 40 } }),
  });
  const review = await settingsOf(draft);
  expect(review.settings.rubricPassMark).toMatchObject({
    value: 40,
    source: 'this experiment',
    reset: { value: null, source: 'platform default' },
  });
  expect(review.overrides).toContainEqual({
    setting: 'rubricPassMark',
    name: 'Rubric pass mark',
    value: '40%',
    default: 'Each task’s pass mark',
  });
});
test('every value that differs from its default is listed, with the default beside it', async () => {
  const draft = await newDraft(engineer, 'Overrides');
  await engineer.call('PUT', draft, { name: 'Overrides', plan: planWith(tuned) });

  expect((await settingsOf(draft)).overrides).toEqual([
    {
      setting: 'tasksUsed',
      name: 'Tasks used',
      value: `2 of ${String(tasks.size)}`,
      default: `All ${String(tasks.size)}`,
    },
    { setting: 'trialsPerMainTask', name: 'Trials per main task', value: '8', default: '5' },
    { setting: 'trialsPerOtherTask', name: 'Trials per other task', value: '2', default: '5' },
    { setting: 'concurrentTrials', name: 'Concurrent trials', value: '2', default: '4' },
    { setting: 'confidenceLevel', name: 'Confidence level', value: '90%', default: '95%' },
    {
      setting: 'minimumDifference',
      name: 'Minimum difference',
      value: '3 points',
      default: 'None',
    },
    { setting: 'maximumUnscored', name: 'Maximum unscored trials', value: '10%', default: '5%' },
    {
      setting: 'groupBy',
      name: 'Group results by',
      value: 'Grader',
      default: 'What a task measures',
    },
  ]);
});

test('an analysis that is looser than the default is a limitation, in words, and a stricter one is not', async () => {
  const limitationsWith = async (analysis: object) => {
    const draft = await newDraft(engineer, 'Limitations');
    const { status } = await engineer.call('PUT', draft, {
      name: 'Limitations',
      plan: planWith({ analysis }),
    });
    expect(status).toBe(200);
    return (await settingsOf(draft)).limitations;
  };

  expect(await limitationsWith({ confidenceLevel: 90, maximumUnscored: 10 })).toEqual([
    'The confidence level is 90%, lower than the default of 95%, so luck is more likely to look like a result.',
    'Up to 10% of the trials of a config may be unscored, more than the default of 5%, and the missing trials may not be random.',
  ]);
  expect(await limitationsWith({ maximumUnscored: 5.5 })).toHaveLength(1);
  expect(await limitationsWith({ confidenceLevel: 99, maximumUnscored: 0 })).toEqual([]);
  expect(await limitationsWith({})).toEqual([]);
});

test('an analysis setting outside its options is refused with the options', async () => {
  const refusals: [object, string][] = [
    [{ confidenceLevel: 80 }, 'The confidence level is 90, 95 or 99%'],
    [{ confidenceLevel: '95' }, 'The confidence level is 90, 95 or 99%'],
    [{ maximumUnscored: -1 }, 'The maximum of unscored trials is from 0 to 100%'],
    [{ maximumUnscored: 100.5 }, 'The maximum of unscored trials is from 0 to 100%'],
    [{ maximumUnscored: '' }, 'The maximum of unscored trials is from 0 to 100%'],
    [{ minimumDifference: 0 }, 'The minimum difference is none, or more than 0 and at most 100'],
    [{ minimumDifference: 101 }, 'The minimum difference is none, or more than 0 and at most 100'],
    [{ groupBy: 'model' }, 'Results are grouped by grader or measure'],
    [{ rubricPassMark: 101 }, 'rubricPassMark'],
  ];
  for (const [analysis, message] of refusals) {
    expect(await refusalOf({ analysis }), JSON.stringify(analysis)).toContain(message);
  }
  for (const analysis of [
    { rubricPassMark: 80 },
    { maximumUnscored: 0 },
    { maximumUnscored: 100 },
  ]) {
    await reviewOf({ analysis });
  }
});

test('the plan lists its spending cap as an override until it is reset', async () => {
  const draft = await newDraft(engineer, 'Budget');
  const execution = { spendingCap: { unit: 'usd', amount: 15 } };
  await engineer.call('PUT', draft, { name: 'Budget', plan: planWith({ execution }) });
  const { settings, overrides } = await settingsOf(draft);
  expect(settings).toMatchObject({ spendingCap: ownValue(execution.spendingCap, null) });
  expect(overrides).toContainEqual({
    setting: 'spendingCap',
    name: 'Spending cap',
    value: '$15.00',
    default: 'None',
  });
});

test('a model config refuses every unsupported setting together, including temperature with the model’s default thinking', async () => {
  const { modelEntryVersionId } = await houseModel();
  const { status, body } = await engineer.call('POST', project + '/model-configs', {
    name: 'Unsupported',
    modelEntryVersionId,
    settings: { temperature: 0.3, maxOutputTokens: 400000 },
    reason: 'To try it',
  });
  expect(status).toBe(400);
  const { message } = z.object({ message: z.string() }).parse(body);
  expect(message).toContain('Temperature');
  expect(message).toContain('thinkingEffort to none');
  expect(message).toContain('Max output tokens — Above the maximum. Use at most 128,000.');
});

test('a new thinking effort in the capability map is usable when saving a model config', async () => {
  const { modelEntryId } = await houseModel();
  const path = '/api/model-entries/' + modelEntryId;
  const { currentVersion } = modelSchema.parse((await admin.call('GET', path)).body);
  const content = currentVersion.content;
  const effort = content.capabilities.settings.thinking_effort;
  if (!effort?.values) throw new Error('No effort levels');
  effort.values.push('extended');
  const saved = await admin.call('POST', path + '/versions', {
    baseVersionId: currentVersion.id,
    content,
    reason: 'New effort level',
  });
  expect(saved.status).toBe(201);
  const after = modelSchema.parse((await admin.call('GET', path)).body);
  expect(
    await engineer.call('POST', project + '/model-configs', {
      name: 'Extended thinking',
      modelEntryVersionId: after.currentVersion.id,
      settings: { thinkingEffort: 'extended' },
      reason: 'To try it',
    }),
  ).toMatchObject({ status: 201, body: { settings: { thinkingEffort: 'extended' } } });
});

test('search includes older matches beyond a full batch of newer drafts', async () => {
  const oldest = await newDraft(engineer, 'Batch boundary');
  for (let i = 0; i < 50; i++) await newDraft(engineer, 'Newer draft');
  const newest = await newDraft(engineer, 'Batch boundary');
  const list = await engineer.call('GET', project + '/experiments?search=boundary');
  expect(list.body).toMatchObject([
    { id: newest.split('/').at(-1) },
    { id: oldest.split('/').at(-1) },
  ]);
});

test('three runs support three distinct pairs with differences measured from each reference', async () => {
  const model = 'Second model';
  const address = await comparing([model, allSettings], 'Three pairs', {
    comparisons: [
      [model, allSettings],
      [model, allSettings],
      [allSettings, model],
      ['House config', model],
      [allSettings, allSettings],
    ],
  });
  const { plan, review } = await readExperiment(engineer, address);
  const [b, c] = plan.compared.map(({ configVersionId }) => configVersionId);
  const extra = { referenceId: b, configVersionId: c };
  expect(plan.comparisons).toEqual([extra]);
  expect(review).toMatchObject({
    configCount: 3,
    trialCount: 21,
    comparisons: [
      { referenceId: plan.baselineId, configVersionId: b, differences: ['model'] },
      { referenceId: plan.baselineId, configVersionId: c },
      {
        ...extra,
        differences: [
          'model',
          'temperature',
          'thinkingEffort',
          'maxOutputTokens',
          'stepBudget',
          'tokenBudget',
        ],
      },
    ],
  });
});
