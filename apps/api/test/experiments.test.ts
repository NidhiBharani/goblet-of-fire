import { readHarnesses } from '../src/setup/harness-folder.js';
import { harnessesFolder } from './platform.js';
import { modelSchema } from '../src/models/models.schema.js';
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
/** The config versions of the project by name, and the published task versions by name. */
let configs: Map<string, string>;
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
  configs = await versionsOf(project, 'configs');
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

/** Configs beside those of setup, each different in a known way. No route makes a config yet. */
async function addConfigs(): Promise<void> {
  const database = new Database(platform.settings());
  try {
    const seeded = await database.configVersion.findFirstOrThrow({
      where: { config: { projectId: project.split('/').at(-1) ?? '' } },
      include: { config: true, harnessBuild: true, modelEntry: true },
      orderBy: { createdAt: 'asc' },
    });
    const { harnessBuild, modelEntry } = seeded;
    const newerBuild = await database.harnessBuild.findFirstOrThrow({
      where: { name: harnessBuild.name, id: { not: harnessBuild.id }, status: { installed: true } },
    });
    const otherHarness = await database.harnessBuild.findFirstOrThrow({
      where: { name: { not: harnessBuild.name }, status: { installed: true } },
    });
    const otherModel = await database.modelEntry.findUniqueOrThrow({
      where: { name: 'mistral-5-nano' },
    });
    const settings = {
      memoryMode: 'on' as const,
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
      { ...same, name: 'Earlier build', harnessBuild: newerBuild },
      {
        ...same,
        name: 'Other harness',
        harnessBuild: otherHarness,
        settings: { ...settings, memoryMode: 'off' as const },
      },
      { ...same, name: 'Other model', modelEntry: otherModel },
      {
        ...same,
        name: 'All settings',
        modelEntry: otherModel,
        settings: {
          memoryMode: 'on' as const,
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
    taskSetVersionId,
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
  const address = await newDraft(engineer, name);
  for (const [other, variable] of [
    ['Fewer steps', 'Step budget'],
    ['All settings', 'Several'],
  ] as const) {
    expect(
      (
        await engineer.call('PUT', address, {
          name,
          plan: planWith({ compared: [{ configVersionId: config(other), label: other }] }),
        })
      ).status,
    ).toBe(200);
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

test('the same config version twice is refused, as the baseline or among the others', async () => {
  const again = (name: string) => ({ configVersionId: config(name), label: 'Again' });

  expect(await refusalOf({ compared: [again('House config')] })).toBe(
    'House config v1 is in the plan twice.',
  );
  expect(await refusalOf({ compared: [again('Other model'), again('Other model')] })).toBe(
    'Other model v1 is in the plan twice.',
  );
  const shouted = { configVersionId: config('House config').toUpperCase(), label: 'Again' };
  expect(await refusalOf({ compared: [shouted] })).toBe('House config v1 is in the plan twice.');
});

test('a config, task or publication of another project is refused', async () => {
  const [theirConfigs, theirTasks] = [
    await versionsOf(otherProject, 'configs'),
    await versionsOf(otherProject, 'tasks'),
  ];
  const theirs = idOf(theirConfigs, 'House config');

  expect(
    await refusalOf({
      comparisons: [{ referenceId: theirs, configVersionId: config('Fewer steps') }],
    }),
  ).toBe('Choose both sides of each comparison from the selected configs.');
  expect(await refusalOf({ baselineId: theirs })).toBe(
    'The plan names a config version that this project does not have.',
  );
  expect(await refusalOf({ compared: [{ configVersionId: theirs, label: 'Theirs' }] })).toBe(
    'The plan names a config version that this project does not have.',
  );
  expect(
    await refusalOf({ tasks: [{ taskVersionId: idOf(theirTasks, 'Order total'), main: true }] }),
  ).toBe('The plan names a task version that this project does not have.');
  const other = await newDraft(admin, 'Their plan', otherProject);
  const { plan } = z
    .object({ plan: z.object({ taskSetVersionId: z.string() }) })
    .parse((await admin.call('GET', other)).body);
  expect(await refusalOf({ taskSetVersionId: plan.taskSetVersionId, tasks: [] })).toBe(
    'Choose tasks from the named task set version.',
  );
});

test('a task can only appear once in a plan', async () => {
  const main = { taskVersionId: task('Order total'), main: true };

  expect(await refusalOf({ tasks: [main, { ...main, main: false }] })).toBe(
    'Order total is in the plan twice.',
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
  const plan = planWith({
    execution: { spendingCap: { unit: 'tokens', amount: 1000 } },
    ...changes,
  });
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
      compared: [...compared, { configVersionId: config('Earlier build'), label: 'Newer' }],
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
  expect(await reviewOf({ tasks: [] })).toMatchObject({
    ready: false,
    missing: ['No task', 'No main task'],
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
    'Earlier build': { finding: 'one difference', differences: ['harnessVersion'] },
    'Other harness': { finding: 'several differences', differences: ['harness', 'memoryMode'] },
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

  expect((await reviewOf({ compared })).comparisons).toMatchObject(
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

const versionSchema = z.looseObject({
  versionId: z.string(),
  name: z.string(),
  number: z.number(),
  note: z.string(),
  contentHash: z.string(),
  harnessBuildId: z.string(),
  modelEntryId: z.string(),
  settings: z.record(z.string(), z.unknown()),
});

async function configVersion(id: string) {
  const { status, body } = await engineer.call('GET', `${project}/config-versions/${id}`);
  expect(status).toBe(200);
  return versionSchema.parse(body);
}

/** Every version of a config, newest first. */
async function versionsOfConfig(name: string) {
  const { body } = await engineer.call('GET', `${project}/config-versions`);
  return z
    .array(versionSchema)
    .parse(body)
    .filter((version) => version.name === name);
}

/** A change to a config version in the plan: all it holds, with what differs. */
async function changeTo(
  versionId: string,
  { settings, ...rest }: { settings?: object; [part: string]: unknown },
) {
  const { harnessBuildId, modelEntryId, settings: stored } = await configVersion(versionId);
  return {
    configVersionId: versionId,
    harnessBuildId,
    modelEntryId,
    settings: { ...stored, ...settings },
    reason: 'To try it',
    ...rest,
  };
}

const plannedSchema = z.object({
  plan: z.object({
    baselineId: z.string(),
    compared: z.array(z.object({ configVersionId: z.string() })),
  }),
  review: z.object({ comparisons: z.array(z.unknown()) }),
});

/** Saves a plan with changes to its configs, and returns what it then names. */
async function saveChanges(configChanges: object[], changes: object = {}, draft?: string) {
  const address = draft ?? (await newDraft(engineer, 'Tuned'));
  const plan = planWith(changes);
  const { status, body } = await engineer.call('PUT', address, {
    name: 'Tuned',
    plan,
    configChanges,
  });
  expect(body).toHaveProperty('plan');
  expect(status).toBe(200);
  const saved = plannedSchema.parse(body);
  return {
    address,
    baselineId: saved.plan.baselineId,
    comparedIds: saved.plan.compared.map(({ configVersionId }) => configVersionId),
    comparisons: saved.review.comparisons,
  };
}

test('a changed config is saved with the plan as its next version, with the reason', async () => {
  const startedFrom = await configVersion(config('Fewer steps'));

  const saved = await saveChanges([
    await changeTo(startedFrom.versionId, {
      settings: { stepBudget: 12, temperature: 0.3, thinkingEffort: 'none' },
      reason: 'Steps past 12 were never used',
    }),
  ]);

  const [newest, ...earlier] = await versionsOfConfig('Fewer steps');
  expect(newest).toMatchObject({
    number: 2,
    startedFromId: startedFrom.versionId,
    savedById: anyId,
    note: 'Steps past 12 were never used',
    harnessBuildId: startedFrom.harnessBuildId,
    modelEntryId: startedFrom.modelEntryId,
    settings: { stepBudget: 12, temperature: 0.3, thinkingEffort: 'none', tokenBudget: 200_000 },
  });
  expect(newest?.contentHash).not.toBe(startedFrom.contentHash);
  // The version it started from is as it was, and the plan names the new one in its place.
  expect(earlier).toEqual([startedFrom]);
  expect(saved.comparedIds).toEqual([newest?.versionId]);
  expect((await engineer.call('GET', saved.address)).body).toMatchObject({
    plan: { baselineId: config('House config'), compared: [{ label: '20 steps' }] },
    review: { comparisons: [{ differences: ['temperature', 'thinkingEffort', 'stepBudget'] }] },
  });
});

test('a label that names the version goes to the version a change makes, and one that was written stays', async () => {
  const changed = await changeTo(config('Same again'), { settings: { stepBudget: 9 } });
  for (const [label, after] of [
    ['Same again v1', 'Same again v2'],
    ['Mine', 'Mine'],
  ]) {
    const compared = [{ configVersionId: config('Same again'), label }];
    const { address } = await saveChanges([changed], { compared });
    expect((await engineer.call('GET', address)).body).toMatchObject({
      plan: { compared: [{ label: after }] },
    });
  }
});

test('a save with no change to a config makes no version', async () => {
  const before = await versionsOfConfig('Fewer steps');
  const steps = config('Fewer steps');

  const plain = await saveChanges([]);
  // The same content once more is no change either.
  const same = await saveChanges([await changeTo(steps, {})]);

  expect([plain.comparedIds, same.comparedIds]).toEqual([[steps], [steps]]);
  expect(await versionsOfConfig('Fewer steps')).toEqual(before);
});

test('two configs changed in one save make one version each, after the last of each', async () => {
  // Fewer steps has a second version by now, and the change starts from its first.
  expect(await versionsOfConfig('Fewer steps')).toHaveLength(2);

  const saved = await saveChanges([
    await changeTo(config('Fewer steps'), { settings: { stepBudget: 8 } }),
    await changeTo(config('House config'), { settings: { stepBudget: 8 } }),
  ]);

  const house = await versionsOfConfig('House config');
  const steps = await versionsOfConfig('Fewer steps');
  expect(house.map(({ number }) => number)).toEqual([2, 1]);
  expect(steps.map(({ number }) => number)).toEqual([3, 2, 1]);
  expect(saved.baselineId).toBe(house[0]?.versionId);
  expect(saved.comparedIds).toEqual([steps[0]?.versionId]);
  // They now hold the same, which the plan says.
  expect(saved.comparisons).toMatchObject([
    { configVersionId: steps[0]?.versionId, finding: 'matches', differences: [] },
  ]);
});

test('changes to one config saved at the same moment get a number each', async () => {
  const change = await changeTo(config('Earlier build'), { settings: { stepBudget: 9 } });
  const compared = [{ configVersionId: change.configVersionId, label: 'Newer' }];
  const drafts = await Promise.all(
    Array.from({ length: 6 }, (_, index) => newDraft(engineer, `Draft ${String(index)}`)),
  );

  await Promise.all(drafts.map((draft) => saveChanges([change], { compared }, draft)));

  const numbers = (await versionsOfConfig('Earlier build')).map(({ number }) => number);
  expect(numbers).toEqual([7, 6, 5, 4, 3, 2, 1]);
});

/** What saving changes to configs is refused with, after which no version was made. */
async function refusalOfChanges(changes: object[], who = engineer): Promise<string> {
  const draft = await newDraft(who, 'Refused');
  const readAll = async () => [
    await who.call('GET', draft),
    await who.call('GET', `${project}/config-versions`),
  ];
  const before = await readAll();
  const { status, body } = await who.call('PUT', draft, {
    name: 'Refused',
    plan: planWith(),
    configChanges: changes,
  });
  expect(status).toBe(400);
  expect(await readAll()).toEqual(before);
  const messages = z.union([z.string(), z.array(z.string())]);
  return [z.object({ message: messages }).parse(body).message].flat().join('\n');
}

test('a harness build or a model entry that does not exist is refused, and so is the whole save', async () => {
  const nowhere = '00000000-0000-7000-8000-000000000000';
  const steps = config('Fewer steps');
  // Alone it would be saved.
  const sound = await changeTo(config('House config'), { settings: { stepBudget: 3 } });

  expect(await refusalOfChanges([sound, await changeTo(steps, { harnessBuildId: nowhere })])).toBe(
    'The change to Fewer steps names a harness build that is not installed.',
  );
  expect(await refusalOfChanges([sound, await changeTo(steps, { modelEntryId: nowhere })])).toBe(
    'The change to Fewer steps names a model entry that does not exist.',
  );
});

test('a change to a config that the plan does not name, or two to one, are refused', async () => {
  const elsewhere = await changeTo(config('Other model'), { settings: { stepBudget: 3 } });
  const steps = await changeTo(config('Fewer steps'), { settings: { stepBudget: 3 } });

  expect(await refusalOfChanges([elsewhere])).toBe(
    'There is a change to a config version that the plan does not name.',
  );
  expect(await refusalOfChanges([steps, { ...steps, reason: 'Again' }])).toBe(
    'There are two changes to Fewer steps v1.',
  );
});

test('a setting of the wrong kind, or a change without a reason, is refused with why', async () => {
  const wrong: [object, string][] = [
    [{ temperature: 'warm' }, 'Temperature must be a number'],
    [{ temperature: -1 }, 'Temperature must be zero or more'],
    [{ thinkingEffort: 'enormous' }, 'Choose none or low or medium or high or xhigh or max'],
    [{ maxOutputTokens: 0 }, 'Max output tokens must be above zero'],
    [{ stepBudget: null }, 'Step budget must be a whole number'],
    [{ stepBudget: 2.5 }, 'Step budget must be a whole number'],
    [{ tokenBudget: '9' }, 'Token budget must be a whole number'],
    [{ topP: 1 }, 'topP'],
  ];
  for (const [settings, reason] of wrong) {
    const change = await changeTo(config('Fewer steps'), { settings });
    expect(await refusalOfChanges([change])).toContain(reason);
  }
  const silent = { settings: { stepBudget: 3 }, reason: ' ' };
  expect(await refusalOfChanges([await changeTo(config('Fewer steps'), silent)])).toContain(
    'Give a reason for each config change',
  );
});

test("a token budget over the admin's limit is refused with the limit and who set it", async () => {
  const over = await changeTo(config('Fewer steps'), { settings: { tokenBudget: 500_001 } });
  expect(await refusalOfChanges([over])).toBe(
    'The change to Fewer steps is over a limit. Tokens per trial: 500,001 asked for, at most 500,000, set by the platform.',
  );

  const { limits } = z
    .object({ limits: z.record(z.string(), z.unknown()) })
    .parse((await admin.call('GET', '/api/experiment-limits')).body);
  const lower = { ...limits, tokensPerTrial: 300_000 };
  expect((await admin.call('POST', '/api/experiment-limits', lower)).status).toBeLessThan(300);

  const { settings } = over;
  const above = { ...over, settings: { ...settings, tokenBudget: 300_001 } };
  expect(await refusalOfChanges([above])).toContain('at most 300,000, set by Mara.');
  await saveChanges([{ ...over, settings: { ...settings, tokenBudget: 300_000 } }]);
});

const choices = z.array(z.looseObject({ id: z.string(), name: z.string() }));

test('the harness builds and model entries that exist can be read, and a change adds none', async () => {
  const readAll = async () => {
    const builds = await engineer.call('GET', '/api/harness-builds');
    const entries = await engineer.call('GET', '/api/model-entries');
    return { builds: choices.parse(builds.body), entries: choices.parse(entries.body) };
  };
  const before = await readAll();
  const { harness } = z
    .object({ harness: z.object({ name: z.string(), version: z.string() }) })
    .parse(await configVersion(config('House config')));
  const expected = readHarnesses(harnessesFolder)
    .flatMap(({ manifest: { name, version, other_versions } }) =>
      [version, ...(other_versions ?? [])].map((release) => ({ name, version: release })),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.version.localeCompare(b.version, 'en', { numeric: true }),
    );
  expect(before.builds.map(({ name, version }) => ({ name, version }))).toEqual(expected);
  const older = expected.find(
    (b) => b.name === harness.name && b.version !== harness.version,
  )?.version;
  expect(before.entries.map(({ name }) => name)).toEqual(['gpt-6-luna', 'mistral-5-nano']);

  const newer = before.builds.find(({ version }) => version === older)?.id;
  const other = before.entries.find(({ name }) => name === 'mistral-5-nano')?.id;
  const saved = await saveChanges([
    await changeTo(config('House config'), { harnessBuildId: newer }),
    await changeTo(config('Fewer steps'), {
      harnessBuildId: newer,
      modelEntryId: other,
      settings: { stepBudget: 30 },
    }),
  ]);

  expect(saved.comparisons).toMatchObject([
    { configVersionId: saved.comparedIds[0], finding: 'one difference', differences: ['model'] },
  ]);
  expect(await configVersion(saved.comparedIds[0] ?? '')).toMatchObject({
    harness: { name: harness.name, version: older },
    model: 'mistral-5-nano',
  });
  expect(await readAll()).toEqual(before);
});

test("a change to a config is refused in another person's draft, and makes no version", async () => {
  const admins = await newDraft(admin, 'Of the admin');
  const before = await versionsOfConfig('Fewer steps');
  const configChanges = [await changeTo(config('Fewer steps'), { settings: { stepBudget: 2 } })];
  const change = { name: 'Changed', plan: planWith(), configChanges };

  expect(await engineer.call('PUT', admins, change)).toMatchObject({
    status: 403,
    body: { message: 'Only the owner or an admin can do this.' },
  });
  expect(await versionsOfConfig('Fewer steps')).toEqual(before);

  expect((await admin.call('PUT', admins, change)).status).toBe(200);
  expect(await versionsOfConfig('Fewer steps')).toHaveLength(before.length + 1);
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

test('a plan refuses every unsupported setting together, including temperature with the model’s default thinking', async () => {
  const message = await refusalOfChanges([
    await changeTo(config('House config'), {
      settings: { temperature: 0.3, maxOutputTokens: 400000 },
    }),
  ]);
  expect(message).toContain('Temperature');
  expect(message).toContain('thinkingEffort to none');
  expect(message).toContain('Max output tokens — Above the maximum. Use at most 128,000.');
});

test('a new thinking effort in the capability map is usable when saving a config version', async () => {
  const id = config('House config');
  const { modelEntryId } = await configVersion(id);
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
  const { baselineId } = await saveChanges([
    await changeTo(id, { settings: { thinkingEffort: 'extended' } }),
  ]);
  expect((await configVersion(baselineId)).settings.thinkingEffort).toBe('extended');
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
  const address = await newDraft(engineer, 'Three pairs');
  const a = config('House config');
  const b = config('Other model');
  const c = config('All settings');
  const extra = { referenceId: b, configVersionId: c };
  const compared = [
    { configVersionId: b, label: 'New model' },
    { configVersionId: c, label: 'New settings' },
  ];
  const plan = planWith({
    compared,
    comparisons: [
      extra,
      extra,
      { referenceId: c, configVersionId: b },
      { referenceId: a, configVersionId: b },
      { referenceId: c, configVersionId: c },
    ],
  });
  const result = await engineer.call('PUT', address, { name: 'Three pairs', plan });
  expect(result).toMatchObject({
    status: 200,
    body: {
      plan: { comparisons: [extra] },
      review: {
        configCount: 3,
        trialCount: 21,
        comparisons: [
          { referenceId: a, configVersionId: b, differences: ['model'] },
          { referenceId: a, configVersionId: c },
          {
            ...extra,
            differences: [
              'temperature',
              'thinkingEffort',
              'maxOutputTokens',
              'stepBudget',
              'tokenBudget',
            ],
          },
        ],
      },
    },
  });
});
