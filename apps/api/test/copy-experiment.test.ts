import { observeRealModel } from '../src/models/versions.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { sessionSchema } from '../src/accounts/account.schema.js';
import {
  copyPreviewSchema,
  repeatPreviewSchema,
  experimentTrialsSchema,
  experimentListSchema,
  experimentStateSchema,
  madeExperimentSchema,
} from '../src/experiments/experiment.schema.js';
import { isObstacle } from '../src/experiments/review-plan.js';
import { Database } from '../src/database/database.js';
import { snapshot, readContent } from '../src/tasks/versions.js';
import { taskListSchema, taskVersionListSchema } from '../src/tasks/task.schema.js';
import { limitsInForceSchema } from '../src/experiment-limits/experiment-limits.schema.js';
import { makeDraft, readExperiment, withoutVersions } from './experiment-drafts.js';
import {
  newPassword,
  Platform,
  runConfigName,
  usePasswordLink,
  Visitor,
  type TestConfig,
} from './platform.js';

const testPassword = newPassword();

/** There is no orchestrator here, so what is started keeps running. */
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
let secondEngineer: Visitor;
let project: string;

beforeAll(async () => {
  platform = await Platform.start({
    TEST_ACCOUNTS_PASSWORD: testPassword,
    TEST_TASKS: '1',
    WIDEST_NETWORK_POLICY: 'limited',
  });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', testPassword);
  secondEngineer = new Visitor(started.origin);
  await secondEngineer.signIn('second-engineer@test.example', testPassword);
  project = await projectNamed('Sample project');
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function projectNamed(name: string): Promise<string> {
  const { projects } = sessionSchema.parse((await admin.call('GET', '/api/session')).body);
  return projects.find((found) => found.name === name)?.id ?? '';
}

const plan = {
  main: ['Recall 01, second model only', 'Recall 11, both models'],
  other: ['Report 12, neither model'],
  trialsPerTask: { main: 3, other: 2 },
};

/** Copies an experiment and returns the address of the copy. */
async function copy(who: Visitor, source: string, body?: object): Promise<string> {
  const answer = await who.call('POST', `${source}/copies`, body);
  expect(answer).toMatchObject({ status: 201 });
  return `/api/projects/${project}/experiments/${madeExperimentSchema.parse(answer.body).id}`;
}

test('a repeat previews the locked plan for free and only confirmation starts a linked run for its caller', async () => {
  const address = await makeDraft(
    engineer,
    project,
    { ...plan, analysis: { confidenceLevel: 90, minimumDifference: 4 } },
    'Original',
  );
  const previewAddress = address + '/repeat-preview';
  const repeats = address + '/repeats';
  expect((await secondEngineer.call('GET', previewAddress)).status).toBe(409);
  expect((await secondEngineer.call('POST', repeats)).status).toBe(409);
  expect((await engineer.call('POST', address + '/start', { seed: 7 })).status).toBe(202);
  const source = await readExperiment(engineer, address);
  const preview = repeatPreviewSchema.parse(
    (await secondEngineer.call('GET', previewAddress)).body,
  );
  expect(preview.plan).toEqual(source.plan);
  expect(preview.estimate).toEqual(source.estimate);
  expect(preview.checks.every((check) => check.matched)).toBe(true);
  expect(new Set(preview.checks.map((check) => check.part))).toEqual(
    new Set(['Harness build', 'Model entry', 'Task version', 'Settings', 'Outside addresses']),
  );
  expect(preview.changes).toEqual([]);
  expect((await readExperiment(engineer, address)).repeats).toEqual([]);
  const made = await secondEngineer.call('POST', repeats);
  expect(made.status).toBe(201);
  const { id } = madeExperimentSchema.parse(made.body);
  const repeated = await readExperiment(engineer, `/api/projects/${project}/experiments/${id}`);
  expect(repeated).toMatchObject({
    name: 'Repeat of Original',
    state: 'running',
    owner: { name: 'Second engineer' },
    repeatedFrom: { id: source.id, name: 'Original' },
    repeatChanges: [],
  });
  expect(withoutVersions(repeated.plan)).toEqual(withoutVersions(source.plan));
  expect(repeated.lock?.seed).not.toBe(7);
  expect(repeated.lock?.trials).toEqual(source.lock?.trials);
  expect((await readExperiment(engineer, address)).repeats).toEqual([
    { id, name: repeated.name, repeatChanges: [] },
  ]);
});

test('only the exact current reductions and removed addresses can be accepted, and both experiments show them', async () => {
  await setLimits({ addresses: ['gone.example'] });
  try {
    const address = await makeDraft(engineer, project, {
      ...plan,
      execution: { addresses: ['gone.example'], concurrentTrials: 4 },
    });
    expect((await engineer.call('POST', address + '/start')).status).toBe(202);
    const original = await readExperiment(engineer, address);
    const preview = async () =>
      repeatPreviewSchema.parse((await engineer.call('GET', address + '/repeat-preview')).body);
    const confirm = (acceptedChanges: string[]) =>
      engineer.call('POST', address + '/repeats', { acceptedChanges });
    await setLimits({ addresses: [], concurrentTrials: 2 });
    const stale = await preview();
    expect(stale.changes.join(' ')).toContain('gone.example');
    expect(stale.changes.join(' ')).toContain('Concurrent trials');
    expect((await confirm([])).status).toBe(409);
    await setLimits({ tokensPerTrial: 150000 });
    expect((await confirm(stale.changes)).status).toBe(409);
    expect((await readExperiment(engineer, address)).repeats).toEqual([]);
    const { changes, checks } = await preview();
    expect(checks.filter((check) => !check.matched).map((check) => check.part)).toEqual([
      'Settings',
      'Outside addresses',
    ]);
    expect(changes).toHaveLength(4);
    const { id } = madeExperimentSchema.parse((await confirm(changes)).body);
    const target = `/api/projects/${project}/experiments/${id}`;
    const repeated = await readExperiment(engineer, target);
    // The matrix of the repeat holds the lower token budget.
    expect(withoutVersions({ ...repeated.plan, matrix: undefined })).toEqual(
      withoutVersions({
        ...original.plan,
        matrix: undefined,
        execution: { ...original.plan.execution, concurrentTrials: 2, addresses: [] },
      }),
    );
    expect(repeated.repeatChanges).toEqual(changes);
    expect((await readExperiment(engineer, address)).repeats[0]?.repeatChanges).toEqual(changes);
    const [trial] = experimentTrialsSchema.parse(
      (await engineer.call('GET', target + '/trials')).body,
    );
    expect(
      (await engineer.call('GET', `/api/projects/${project}/trials/${trial?.id ?? ''}`)).body,
    ).toMatchObject({ terms: { tokenBudget: 150000, addresses: [] } });
  } finally {
    await setLimits({ tokensPerTrial: 500000, addresses: [], concurrentTrials: 8 });
  }
});

// Completion needs the orchestrator and is covered in experiment-run.test.ts.
const steps = {
  draft: [],
  running: ['start'],
  paused: ['start', 'pause'],
  cancelled: ['start', 'cancel'],
};
test.each(experimentStateSchema.options.filter((state) => state !== 'completed'))(
  'a copy of a %s experiment belongs to the copier and keeps the setup alone',
  async (state) => {
    const address = await makeDraft(engineer, project, plan, 'Memory pilot');
    for (const step of steps[state]) {
      const answer = await engineer.call('POST', `${address}/${step}`);
      expect(answer.status).toBe(step === 'start' ? 202 : 200);
    }
    const source = await readExperiment(engineer, address);
    expect(source.state).toBe(state);
    expect(source.plan.hypothesis).not.toBe('');
    expect(source.copiedFrom).toBeNull();

    const duplicate = await copy(secondEngineer, address);
    const copied = await readExperiment(engineer, duplicate);

    expect(copied).toMatchObject({
      name: 'Copy of Memory pilot',
      state: 'draft',
      owner: { name: 'Second engineer' },
      // No runs, trials or anything else that a start makes.
      lock: null,
      copiedFrom: { id: source.id, name: 'Memory pilot' },
    });
    expect(withoutVersions(copied.plan)).toEqual(
      withoutVersions({ ...source.plan, hypothesis: '' }),
    );
    expect(await secondEngineer.call('GET', `${duplicate}/trials`)).toEqual({
      status: 200,
      body: [],
    });
    expect(await readExperiment(engineer, address)).toEqual(source);
  },
);

/** The contracts' first valid example of a type. */
function exampleOf(type: string): unknown {
  const examples = resolve(import.meta.dirname, '../../../packages/contracts/examples');
  const file: unknown = JSON.parse(readFileSync(resolve(examples, `${type}.json`), 'utf8'));
  const { valid } = z.object({ valid: z.record(z.string(), z.unknown()) }).parse(file);
  return Object.values(valid)[0];
}

const isPart = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Where two plans hold the same, part by part. */
function sameParts(one: Record<string, unknown>, other: Record<string, unknown>): string[] {
  return Object.entries(one).flatMap(([name, value]) => {
    const beside = other[name];
    if (isPart(value) && isPart(beside)) {
      return sameParts(value, beside).map((part) => `${name}.${part}`);
    }
    return JSON.stringify(value) === JSON.stringify(beside) ? [name] : [];
  });
}

test('every part of a plan that can be set is copied', async () => {
  const experiments = `/api/projects/${project}/experiments`;
  const made = await engineer.call('POST', experiments, { name: 'Untouched' });
  const { id } = madeExperimentSchema.parse(made.body);
  const untouched = await readExperiment(engineer, `${experiments}/${id}`);
  await setLimits({ addresses: ['allowed.example'] });
  const db = new Database(platform.settings());
  const judge = await db.modelEntry.findFirstOrThrow({ where: { state: 'approved' } });
  await db.$transaction(async (tx) => {
    await observeRealModel(tx, judge.id, judge.name);
    await tx.judgeCalibration.create({
      data: {
        modelEntryId: judge.id,
        realModel: judge.name,
        state: 'eligible',
        labels: [],
        marks: [],
      },
    });
  });
  await db.$disconnect();
  expect(
    (
      await admin.call('POST', '/api/projects/' + project + '/task-sets/' + project + '/versions', {
        note: 'Updated task set',
      })
    ).status,
  ).toBe(201);
  const source = await makeDraft(engineer, project, plan, 'Tuned');
  const planned = await readExperiment(engineer, source);
  const tuned = {
    ...planned.plan,
    inspection: {
      traceDetail: 'without_tool_output',
      retainedFiles: 'none',
      suggestFailureCauses: true,
    },
    execution: {
      ...planned.plan.execution,
      concurrentTrials: 2,
      platformFaultRetries: 1,
      timeLimitMinutes: 5,
      processors: 1,
      memoryGb: 2,
      diskGb: 5,
      addresses: ['allowed.example'],
    },
    presets: ['model comparison'],
    analysis: {
      rubricPassMark: 75,
      judgeModelEntryId: judge.id,
      confidenceLevel: 90,
      minimumDifference: 3,
      maximumUnscored: 10,
      groupBy: 'grader',
    },
    sampleSize: {
      request: exampleOf('SampleSizeRequest'),
      result: exampleOf('SampleSizeResult'),
      reason: 'More trials save few tasks.',
    },
  };
  const saved = await engineer.call('PUT', source, { name: 'Tuned', plan: tuned });
  expect(saved).toMatchObject({ status: 200, body: { plan: tuned } });
  const changed = await readExperiment(engineer, source);
  expect(changed.review.settings).toMatchObject({
    rubricPassMark: { value: 75, source: 'this experiment', reset: { value: null } },
    judgeModelEntryId: { value: judge.id, source: 'this experiment', reset: { value: null } },
  });
  expect(changed.review.overrides).toContainEqual(
    expect.objectContaining({
      setting: 'judgeModelEntryId',
      value: judge.name,
      default: 'Platform default',
    }),
  );
  expect(changed.review.overrides).toContainEqual(
    expect.objectContaining({
      setting: 'rubricPassMark',
      value: '75%',
      default: 'Each task’s pass mark',
    }),
  );
  // A setting that is added to the plan fails here until this test changes it too.
  expect(sameParts(untouched.plan, changed.plan)).toEqual([]);

  // The dialog can show the exact plan, including the sample size and all settings.
  expect(await preview(source)).toMatchObject({ plan: { ...tuned, hypothesis: '' } });
  const copied = await readExperiment(engineer, await copy(engineer, source));

  expect(withoutVersions(copied.plan)).toEqual(
    withoutVersions({ ...changed.plan, hypothesis: '' }),
  );
  // What the presets vary is that of the copy too.
  expect(copied.variable).toBe('Model');
  await setLimits({ addresses: [] });
});

test('the name of a copy is cut where an experiment name must end', async () => {
  // 120 long, and the cut would fall in the middle of the last character.
  const longest = await makeDraft(
    engineer,
    project,
    plan,
    `${'x'.repeat(111)}\u{1f9ea}${'y'.repeat(7)}`,
  );

  const { name } = await readExperiment(engineer, await copy(engineer, longest));

  expect(name).toBe(`Copy of ${'x'.repeat(111)}`);
});

test('an experiment that is not in the project is not copied', async () => {
  const other = await projectNamed('Other project');
  const elsewhere = await admin.call('POST', `/api/projects/${other}/experiments`, {
    name: 'Else',
  });
  const { id: elsewhereId } = madeExperimentSchema.parse(elsewhere.body);

  for (const id of [elsewhereId, 'not-an-id', '00000000-0000-7000-8000-000000000000']) {
    const address = `/api/projects/${project}/experiments/${id}`;
    expect((await engineer.call('POST', `${address}/copies`)).status, id).toBe(404);
    expect((await engineer.call('GET', `${address}/copy-preview`)).status, id).toBe(404);
  }
  const theirs = `/api/projects/${other}/experiments/${elsewhereId}/copies`;
  expect(await engineer.call('POST', theirs)).toMatchObject({
    status: 403,
    body: { permission: 'experiment.view' },
  });
});

/** Saves a next version of a task, with these changes, and returns its id. No route does yet. */
async function saveNextVersion(
  name: string,
  changes: { networkPolicy?: 'limited'; allowedDomains?: string[] } = {},
): Promise<string> {
  const database = new Database(platform.settings());
  try {
    const { id, number, startingFiles, checks, ...last } =
      await database.taskVersion.findFirstOrThrow({
        where: { task: { name, projectId: project } },
        orderBy: { number: 'desc' },
      });
    const next = await database.taskVersion.create({
      data: {
        ...last,
        number: number + 1,
        note: `After ${id}`,
        ...snapshot(readContent({ ...last, id, number, startingFiles, checks })),
        startingFiles: startingFiles ?? [],
        checks: checks ?? [],
        createdAt: new Date(),
        ...changes,
      },
    });
    await database.taskVersionState.create({ data: { versionId: next.id, state: 'accepted' } });
    const set = await database.taskSetVersion.findFirstOrThrow({
      where: { setId: project },
      orderBy: { number: 'desc' },
    });
    await database.taskSetVersion.create({
      data: {
        setId: project,
        number: set.number + 1,
        note: 'Publish for copy',
        taskVersionIds: set.taskVersionIds.map((v) => (v === id ? next.id : v)),
        incompleteReviewIds: [],
      },
    });
    return next.id;
  } finally {
    await database.$disconnect();
  }
}

test('a newer version of a task is taken only when it is asked for, and for that task alone', async () => {
  const tasks = { main: ['Recall 02, second model only', 'Recall 03, second model only'] };
  const source = await makeDraft(engineer, project, tasks);
  const newer = await saveNextVersion('Recall 02, second model only');
  await saveNextVersion('Recall 03, second model only');
  const before = await readExperiment(engineer, source);

  const kept = await readExperiment(engineer, await copy(engineer, source));
  const taken = await readExperiment(
    engineer,
    await copy(engineer, source, { newerTaskVersionIds: [newer] }),
  );

  const [second, third] = before.plan.tasks;
  const asked = { ...before.plan, hypothesis: '' };
  expect(withoutVersions(kept.plan)).toEqual(withoutVersions(asked));
  expect(taken.plan.taskSetVersionId).not.toBe(before.plan.taskSetVersionId);
  expect(taken.plan.tasks).toEqual([{ ...second, taskVersionId: newer }, third]);
  const { taskSetVersionId, tasks: chosen } = before.plan;
  expect(withoutVersions({ ...taken.plan, taskSetVersionId, tasks: chosen })).toEqual(
    withoutVersions(asked),
  );
  expect(await readExperiment(engineer, source)).toEqual(before);
});

test('a version to take that is not newer than one in the plan is refused, and nothing is copied', async () => {
  const [recall, report] = ['Recall 04, second model only', 'Report 01, both models'];
  const source = await makeDraft(engineer, project, { main: [recall] });
  const { plan: planned } = await readExperiment(engineer, source);
  const elsewhere = await saveNextVersion(report);
  const newer = [await saveNextVersion(recall), await saveNextVersion(recall)];
  const latest = await copy(engineer, source, { newerTaskVersionIds: newer.slice(1) });
  const count = async () =>
    experimentListSchema.parse(
      (await engineer.call('GET', `/api/projects/${project}/experiments`)).body,
    ).length;
  const before = await count();

  const notNewer = 'A task version to take is not a newer version of a task in the plan.';
  const refusals: [string, string[], string][] = [
    [source, [planned.tasks[0]?.taskVersionId ?? ''], notNewer],
    [source, [elsewhere], notNewer],
    [source, ['00000000-0000-7000-8000-000000000000'], notNewer],
    [latest, newer.slice(0, 1), notNewer],
    [source, newer, 'There are two versions to take of one task.'],
  ];
  for (const [address, newerTaskVersionIds, message] of refusals) {
    const answer = await engineer.call('POST', `${address}/copies`, { newerTaskVersionIds });
    expect(answer).toMatchObject({ status: 400, body: { message } });
  }
  expect(await count()).toBe(before);
});

test('when the newest version changes after preview, the engineer must choose again', async () => {
  const name = 'Recall 09, second model only';
  const source = await makeDraft(engineer, project, { main: [name] });
  const offered = await saveNextVersion(name);
  expect((await preview(source)).tasks[0]?.newest?.versionId).toBe(offered);
  const newest = await saveNextVersion(name);

  const stale = await engineer.call('POST', `${source}/copies`, { newerTaskVersionIds: [offered] });
  expect(stale).toMatchObject({
    status: 409,
    body: {
      message: 'A newer task version is available. Reopen the copy preview to choose again.',
    },
  });
  expect((await preview(source)).tasks[0]?.newest?.versionId).toBe(newest);
  const address = await copy(engineer, source, { newerTaskVersionIds: [newest] });
  expect((await readExperiment(engineer, address)).plan.tasks).toEqual([
    { taskVersionId: newest, main: true },
  ]);
});

/** Puts other limits in force beside those there are, as the admin. */
async function setLimits(changes: {
  concurrentTrials?: number;
  tokensPerTrial?: number;
  addresses?: string[];
}) {
  const { limits } = limitsInForceSchema.parse(
    (await admin.call('GET', '/api/experiment-limits')).body,
  );
  const answer = await admin.call('POST', '/api/experiment-limits', { ...limits, ...changes });
  expect(answer.status).toBeLessThan(300);
}

async function obstaclesIn(address: string): Promise<string[]> {
  const { review } = await readExperiment(engineer, address);
  return review.readiness.filter(isObstacle).map(({ text }) => text);
}

test('the readiness list of a copy names what is above a limit now, and it does not start', async () => {
  const source = await makeDraft(engineer, project, { main: ['Recall 05, second model only'] });
  await engineer.call('POST', `${source}/start`);
  const before = await readExperiment(engineer, source);

  // Every config of setup has a budget of 200,000 tokens.
  const copied = await copy(engineer, source);
  await setLimits({ tokensPerTrial: 150_000 });
  try {
    // A new copy would hold configs that are over the limit.
    expect((await engineer.call('POST', `${source}/copies`)).status).toBe(409);
    const { plan: planned } = await readExperiment(engineer, copied);
    const body = { name: 'Again', plan: { ...planned, hypothesis: 'It still holds.' } };
    expect((await engineer.call('PUT', copied, body)).status).toBe(200);

    const over = (config: TestConfig) =>
      `${runConfigName(config)} v1. Tokens per trial: 200,000 asked for, at most 150,000, set by Mara`;
    expect(await obstaclesIn(copied)).toEqual([over('House config'), over('Second model')]);
    const message = `The plan is not ready. ${over('House config')}. ${over('Second model')}.`;
    expect(await engineer.call('POST', `${copied}/start`)).toMatchObject({
      status: 409,
      body: { message },
    });
    // What was locked before is not measured by a later limit.
    expect(await readExperiment(engineer, source)).toEqual(before);
  } finally {
    await setLimits({ tokensPerTrial: 500_000 });
  }
});

async function preview(source: string) {
  const { status, body } = await engineer.call('GET', `${source}/copy-preview`);
  expect(status).toBe(200);
  return copyPreviewSchema.parse(body);
}

test('before a copy is made, its components are listed, with the tasks that have a newer version', async () => {
  const [recall, report] = ['Recall 06, second model only', 'Report 02, both models'];
  const source = await makeDraft(
    engineer,
    project,
    { main: [recall], other: [report], trialsPerTask: { main: 3, other: 2 } },
    'Memory pilot',
  );
  const { plan: planned } = await readExperiment(engineer, source);
  const presets = ['model comparison'];
  const loose = { ...planned, presets, analysis: { ...planned.analysis, confidenceLevel: 90 } };
  await engineer.call('PUT', source, { name: 'Memory pilot', plan: loose });
  await saveNextVersion(recall);
  const newest = await saveNextVersion(recall);

  const shown = await preview(source);

  expect(shown.plan.taskSetVersionId).toBe(planned.taskSetVersionId);
  expect(shown).toMatchObject({
    name: 'Memory pilot',
    variable: 'Model',
    configs: [
      {
        label: null,
        name: runConfigName('House config'),
        number: 1,
        model: 'gpt-6-luna',
        misfits: [],
      },
      {
        label: 'Second model',
        name: runConfigName('Second model'),
        number: 1,
        model: 'mistral-5-nano',
        misfits: [],
      },
    ],
    trialsPerTask: { main: 3, other: 2 },
  });
  expect(shown.tasks).toEqual([
    {
      versionId: planned.tasks[0]?.taskVersionId,
      name: recall,
      number: 1,
      main: true,
      misfits: [],
      newest: { versionId: newest, number: 3, misfits: [] },
    },
    {
      versionId: planned.tasks[1]?.taskVersionId,
      name: report,
      number: 1,
      main: false,
      misfits: [],
      newest: null,
    },
  ]);
  // Only what differs from its default, beside the trials and the tasks above.
  expect(shown.settings).toEqual([
    { name: 'Spending cap', value: '1,000,000 tokens' },
    { name: 'Confidence level', value: '90%' },
  ]);
});

test('a part that is above a limit or needs an address that is not allowed is marked, by version', async () => {
  const recall = 'Recall 07, second model only';
  await setLimits({ addresses: ['kept.example', 'dropped.example'] });
  const reaching = await saveNextVersion(recall, {
    networkPolicy: 'limited',
    allowedDomains: ['kept.example', 'dropped.example'],
  });
  const source = await makeDraft(engineer, project, {
    main: [recall],
    execution: { addresses: ['kept.example', 'dropped.example'] },
  });
  await saveNextVersion(recall, { networkPolicy: 'limited', allowedDomains: ['Kept.example'] });
  expect((await preview(source)).tasks).toMatchObject([{ versionId: reaching, misfits: [] }]);

  await setLimits({ addresses: ['kept.example'], tokensPerTrial: 150_000 });
  try {
    const { configs, tasks } = await preview(source);

    const overLimit = 'Tokens per trial: 200,000 asked for, at most 150,000, set by Mara';
    expect(configs.map(({ misfits }) => misfits)).toEqual([
      [`${runConfigName('House config')} v1 is over a limit. ${overLimit}`],
      [`${runConfigName('Second model')} v1 is over a limit. ${overLimit}`],
    ]);
    const notAllowed = `${recall} needs dropped.example, which is not on the admin's list of outside addresses`;
    expect(tasks).toMatchObject([
      { number: 2, misfits: [notAllowed], newest: { number: 3, misfits: [] } },
    ]);
    // A copy keeps the outside addresses of the plan, so either one names the address to take off.
    await setLimits({ tokensPerTrial: 500_000 });
    const gone = 'Outside addresses: dropped.example is not on the list, set by Mara';
    const kept = await copy(engineer, source);
    const newerTaskVersionIds = [tasks[0]?.newest?.versionId ?? ''];
    const taken = await copy(engineer, source, { newerTaskVersionIds });
    expect(await obstaclesIn(kept)).toEqual(['No hypothesis', gone]);
    expect(await obstaclesIn(taken)).toEqual(['No hypothesis', gone]);
  } finally {
    await setLimits({ tokensPerTrial: 500_000, addresses: [] });
  }
});

test('every version of every task can be read at once, to choose from', async () => {
  const recall = 'Recall 08, second model only';
  const newer = await saveNextVersion(recall);
  const { status, body } = await engineer.call('GET', `/api/projects/${project}/task-versions`);

  expect(status).toBe(200);
  const versions = taskVersionListSchema.parse(body);
  const own = versions.filter(({ name }) => name === recall);
  expect(own).toMatchObject([
    { versionId: newer, number: 2, networkPolicy: 'no_internet', allowedDomains: [] },
    { number: 1, tags: { measures: 'memory' } },
  ]);
  expect(new Set(own.map(({ taskId }) => taskId)).size).toBe(1);
  const tasks = await engineer.call('GET', `/api/projects/${project}/tasks`);
  expect(new Set(versions.map(({ taskId }) => taskId)).size).toBe(
    taskListSchema.parse(tasks.body).length,
  );
});

test('a disabled model or unavailable build is marked on the copy and blocks its plan', async () => {
  const source = await makeDraft(engineer, project, plan);
  const { plan: original } = await readExperiment(engineer, source);
  expect((await engineer.call('POST', source + '/start')).status).toBe(202);
  const copied = await copy(engineer, source);
  const ready = await makeDraft(engineer, project, plan);
  const repeat = async () =>
    repeatPreviewSchema.parse((await engineer.call('GET', source + '/repeat-preview')).body);
  const baseline = original.matrix?.cells.find((c) => c.configVersionId === original.baselineId);
  if (!baseline?.resolved) throw new Error('Missing baseline');
  const { modelEntryId, harnessBuildId } = baseline.resolved;
  const db = new Database(platform.settings());
  const model = '/api/model-entries/' + modelEntryId;
  try {
    expect((await admin.call('POST', model + '/disable')).status).toBe(201);
    expect((await preview(source)).configs[0]?.misfits.join()).toContain('disabled');
    const disabled = await repeat();
    expect(disabled.checks.find((c) => c.part === 'Model entry')?.matched).toBe(false);
    expect(disabled.blockers.join()).toContain('disabled');
    expect((await engineer.call('POST', source + '/repeats')).status).toBe(409);
    expect((await engineer.call('POST', source + '/copies')).status).toBe(409);
    expect((await obstaclesIn(copied)).join()).toContain('disabled');
    await admin.call('POST', model + '/approve');
    expect((await readExperiment(engineer, ready)).review.ready).toBe(true);
    await db.harnessBuildStatus.update({ where: { harnessBuildId }, data: { installed: false } });
    const refused = await engineer.call('POST', ready + '/start');
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('unavailable');
    expect((await preview(source)).configs[0]?.misfits.join()).toContain('unavailable');
    expect((await obstaclesIn(copied)).join()).toContain('unavailable');
  } finally {
    await db.harnessBuildStatus.update({ where: { harnessBuildId }, data: { installed: true } });
    await db.$disconnect();
    await admin.call('POST', model + '/approve');
  }
});
