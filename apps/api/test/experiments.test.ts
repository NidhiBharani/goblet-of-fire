import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { createConfig } from '../src/configs/create-config.js';
import { Database } from '../src/database/database.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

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
/** The config versions of the project by name, and its task versions. */
let configs: Map<string, string>;
let tasks: Map<string, string>;
let agents: Map<string, string>;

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
  configs = await versionsOf(project, 'configs');
  tasks = await versionsOf(project, 'tasks');
  agents = await agentsOf(project);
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

async function versionsOf(inProject: string, kind: 'configs' | 'tasks') {
  const { body } = await admin.call('GET', `${inProject}/${kind}`);
  return new Map(versions.parse(body).map(({ name, versionId }) => [name, versionId]));
}

async function agentsOf(inProject: string) {
  const { body } = await admin.call('GET', `${inProject}/agents`);
  const list = z.array(z.object({ id: z.string(), name: z.string() })).parse(body);
  return new Map(list.map(({ name, id }) => [name, id]));
}

/** Configs beside the two of setup, each different in a known way. No route makes a config yet. */
async function addConfigs(): Promise<void> {
  const database = new Database(platform.settings());
  try {
    const seeded = await database.configVersion.findFirstOrThrow({
      where: { config: { projectId: project.split('/').at(-1) ?? '' } },
      include: { config: true, harnessBuild: true, modelEntry: true },
      orderBy: { createdAt: 'asc' },
    });
    const { harnessBuild, modelEntry } = seeded;
    const { name: harness, image } = harnessBuild;
    const newerBuild = await database.harnessBuild.create({
      data: { name: harness, version: 'newer', image },
    });
    const otherHarness = await database.harnessBuild.create({
      data: { name: 'Other harness', version: harnessBuild.version, image },
    });
    const otherModel = await database.modelEntry.create({ data: { name: 'other-model' } });
    const settings = {
      temperature: null,
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 30,
      tokenBudget: 200_000,
    };
    const same = {
      projectId: seeded.config.projectId,
      createdById: seeded.config.createdById,
      note: 'Made for a test',
      harnessBuild,
      modelEntry,
      settings,
    };
    for (const config of [
      { ...same, name: 'Same again' },
      { ...same, name: 'Newer build', harnessBuild: newerBuild },
      { ...same, name: 'Other harness', harnessBuild: otherHarness },
      { ...same, name: 'Other model', modelEntry: otherModel },
      {
        ...same,
        name: 'All settings',
        modelEntry: otherModel,
        settings: {
          temperature: 0,
          thinkingEffort: 'low',
          maxOutputTokens: 1_000,
          stepBudget: 10,
          tokenBudget: 1_000,
        },
      },
    ]) {
      await createConfig(database, config);
    }
  } finally {
    await database.$disconnect();
  }
}

function idOf(found: Map<string, string>, name: string): string {
  const id = found.get(name);
  if (id === undefined) throw new Error(`There is no "${name}"`);
  return id;
}

const config = (name: string) => idOf(configs, name);
const task = (name: string) => idOf(tasks, name);

/** A plan of two configs on one main task and one other, with what a test changes. */
function planWith(changes: object = {}) {
  return {
    baselineId: config('House config'),
    compared: [{ configVersionId: config('Fewer steps'), label: '20 steps' }],
    hypothesis: 'Twenty steps are enough.',
    agentIds: [idOf(agents, 'File analyst'), idOf(agents, 'Platform tester')],
    tasks: [
      { taskVersionId: task('Order total'), main: true },
      { taskVersionId: task('Wrong answer'), main: false },
    ],
    trialsPerTask: { main: 5, other: 2 },
    ...changes,
  };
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
      owner: { id: anyId, name: 'Engineer' },
    },
  ]);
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

test('the same config version twice is refused, as the baseline or among the others', async () => {
  const again = (name: string) => ({ configVersionId: config(name), label: 'Again' });

  expect(await refusalOf({ compared: [again('House config')] })).toBe(
    'House config, version 1 is in the plan twice.',
  );
  expect(await refusalOf({ compared: [again('Other model'), again('Other model')] })).toBe(
    'Other model, version 1 is in the plan twice.',
  );
  const shouted = { configVersionId: config('House config').toUpperCase(), label: 'Again' };
  expect(await refusalOf({ compared: [shouted] })).toBe(
    'House config, version 1 is in the plan twice.',
  );
});

test('a version, task or agent of another project is refused', async () => {
  const [theirConfigs, theirTasks, theirAgents] = [
    await versionsOf(otherProject, 'configs'),
    await versionsOf(otherProject, 'tasks'),
    await agentsOf(otherProject),
  ];
  const theirs = idOf(theirConfigs, 'House config');

  expect(await refusalOf({ baselineId: theirs })).toBe(
    'The plan names a config version that this project does not have.',
  );
  expect(await refusalOf({ compared: [{ configVersionId: theirs, label: 'Theirs' }] })).toBe(
    'The plan names a config version that this project does not have.',
  );
  expect(
    await refusalOf({ tasks: [{ taskVersionId: idOf(theirTasks, 'Order total'), main: true }] }),
  ).toBe('The plan names a task version that this project does not have.');
  expect(await refusalOf({ agentIds: [idOf(theirAgents, 'File analyst')], tasks: [] })).toBe(
    'The plan names an agent that this project does not have.',
  );
});

test('a task is in a plan once, under an agent the plan covers', async () => {
  const main = { taskVersionId: task('Order total'), main: true };

  expect(await refusalOf({ tasks: [main, { ...main, main: false }] })).toBe(
    'Order total is in the plan twice.',
  );
  expect(await refusalOf({ agentIds: [idOf(agents, 'Platform tester')], tasks: [main] })).toBe(
    'Order total is a task of File analyst, which the plan does not cover.',
  );
  const analyst = idOf(agents, 'File analyst');
  expect(await refusalOf({ agentIds: [analyst, analyst], tasks: [main] })).toBe(
    'File analyst is in the plan twice.',
  );
});

test('a plan that is not whole or not of the right kind is refused with the reason', async () => {
  const steps = config('Fewer steps');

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

const reviewSchema = z.object({
  review: z.object({
    trialCount: z.number(),
    ready: z.boolean(),
    comparisons: z.array(z.unknown()),
    readiness: z.array(z.object({ state: z.string(), text: z.string() })),
  }),
});

/** What the platform says of a plan once it is saved. */
async function reviewOf(changes: object) {
  const draft = await newDraft(engineer, 'Reviewed');
  const plan = planWith(changes);
  const { status, body } = await engineer.call('PUT', draft, { name: 'Reviewed', plan });
  expect(status).toBe(200);
  const { review } = reviewSchema.parse(body);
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
  const compared = ['Fewer steps', 'Other model'].map((name) => ({
    configVersionId: config(name),
    label: name,
  }));

  // 3 configs x (2 main tasks x 5 trials + 1 other task x 2 trials) = 36.
  expect(await reviewOf({ compared, tasks: someTasks(3, 2) })).toMatchObject({ trialCount: 36 });
  // The storyboard's plan: 12 main tasks and 12 others, 4 configs, 5 trials each, is 480.
  expect(
    await reviewOf({
      compared: [...compared, { configVersionId: config('Newer build'), label: 'Newer' }],
      tasks: someTasks(24, 12),
      trialsPerTask: { main: 5, other: 5 },
    }),
  ).toMatchObject({ trialCount: 480 });
  expect(await reviewOf({ tasks: [] })).toMatchObject({ trialCount: 0 });
});

test('what is missing before a start is named, one by one', async () => {
  const whole = await reviewOf({ tasks: someTasks(12, 10) });
  expect(whole).toMatchObject({ ready: true, missing: [], warnings: [] });

  const lacking: [object, string][] = [
    [{ hypothesis: ' ' }, 'No hypothesis'],
    [{ baselineId: null }, 'No baseline'],
    [{ compared: [] }, 'No config to compare with the baseline'],
    [{ tasks: someTasks(12, 0) }, 'No main task'],
  ];
  for (const [changes, text] of lacking) {
    const review = await reviewOf({ tasks: someTasks(12, 10), ...changes });
    expect(review).toMatchObject({ ready: false, missing: [text], warnings: [] });
  }
  expect(await reviewOf({ tasks: [], agentIds: [] })).toMatchObject({
    ready: false,
    missing: ['No task', 'No main task'],
  });
});

test('a chosen agent with no task in the plan is named, as each config runs the tasks of each', async () => {
  const analystOnly = [{ taskVersionId: task('Order total'), main: true }];

  expect(await reviewOf({ tasks: analystOnly })).toMatchObject({
    ready: false,
    missing: ['No task of Platform tester'],
  });
});

test('fewer than 10 main tasks is a warning that there will be no verdict, and no obstacle', async () => {
  expect(await reviewOf({ tasks: someTasks(12, 9) })).toMatchObject({
    ready: true,
    missing: [],
    warnings: ['9 main tasks. There will be no verdict with fewer than 10'],
  });
});

test('each compared config is shown with what it changes from the baseline', async () => {
  const expected = {
    'Same again': { finding: 'matches', differences: [] },
    'Fewer steps': { finding: 'one difference', differences: ['stepBudget'] },
    'Newer build': { finding: 'one difference', differences: ['harnessVersion'] },
    'Other harness': { finding: 'one difference', differences: ['harness'] },
    'Other model': { finding: 'one difference', differences: ['model'] },
    'All settings': {
      finding: 'several differences',
      differences: [
        'model',
        'temperature',
        'thinkingEffort',
        'maxOutputTokens',
        'stepBudget',
        'tokenBudget',
      ],
    },
  };
  const compared = Object.keys(expected).map((name) => ({
    configVersionId: config(name),
    label: name,
  }));

  expect((await reviewOf({ compared })).comparisons).toEqual(
    Object.entries(expected).map(([name, change]) => ({
      configVersionId: config(name),
      ...change,
    })),
  );
  // With no baseline there is nothing to differ from.
  expect((await reviewOf({ compared, baselineId: null })).comparisons).toEqual([]);
});

test('every version of every config can be read at once, to choose from', async () => {
  const { status, body } = await engineer.call('GET', `${project}/config-versions`);
  const list = z.array(z.looseObject({ versionId: z.string() })).parse(body);

  expect(status).toBe(200);
  expect(list.map(({ versionId }) => versionId)).toEqual([...configs.values()]);
  for (const version of list) {
    const address = `${project}/config-versions/${version.versionId}`;
    expect((await engineer.call('GET', address)).body).toEqual(version);
  }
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

/** The defaults of the Settings sheet (docs/prd/settings.md), before any agent is chosen. */
const defaults = {
  tasksUsed: platformDefault([]),
  trialsPerMainTask: platformDefault(5),
  trialsPerOtherTask: platformDefault(5),
  confidenceLevel: platformDefault(95),
  minimumDifference: platformDefault(null),
  maximumUnscored: platformDefault(5),
  groupBy: platformDefault('agent'),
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
  analysis: { confidenceLevel: 90, minimumDifference: 3, maximumUnscored: 10, groupBy: 'measure' },
};

test('a setting that is changed is changed for its experiment only', async () => {
  const other = await newDraft(engineer, 'Other');
  const draft = await newDraft(engineer, 'Tuned');
  await engineer.call('PUT', draft, { name: 'Tuned', plan: planWith(tuned) });

  const { settings } = await settingsOf(draft);
  expect(settings).toEqual({
    tasksUsed: ownValue([task('Order total'), task('Wrong answer')], [...tasks.values()]),
    trialsPerMainTask: ownValue(8, 5),
    trialsPerOtherTask: ownValue(2, 5),
    confidenceLevel: ownValue(90, 95),
    minimumDifference: ownValue(3, null),
    maximumUnscored: ownValue(10, 5),
    groupBy: ownValue('measure', 'agent'),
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
  expect(await save({ analysis, trialsPerTask: { main: 5, other: 5 } })).toEqual({
    ...defaults,
    tasksUsed: platformDefault([...tasks.values()]),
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
      value: 'What a task measures',
      default: 'Agent',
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
    [{ groupBy: 'model' }, 'Results are grouped by agent, grader or measure'],
    // Not a setting until milestone 4.
    [{ rubricPassMark: 80 }, 'rubricPassMark'],
  ];
  for (const [analysis, message] of refusals) {
    expect(await refusalOf({ analysis }), JSON.stringify(analysis)).toContain(message);
  }
  for (const analysis of [{ maximumUnscored: 0 }, { maximumUnscored: 100 }]) {
    await reviewOf({ analysis });
  }
});
