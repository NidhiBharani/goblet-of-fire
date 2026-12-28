import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import {
  experimentListSchema,
  experimentTrialsSchema,
} from '../src/experiments/experiment.schema.js';
import type { Execution } from '../src/experiments/plan.js';
import { trialSchema } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { newPassword, Platform, sampleProject, usePasswordLink, Visitor } from './platform.js';

const testPassword = newPassword();

/** There is no orchestrator here, so what is started stays as the start left it. */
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
    // The platform's own default, in place of the 10 minutes of the Settings sheet.
    TRIAL_TIME_LIMIT_MINUTES: '12',
  });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', testPassword);
  secondEngineer = new Visitor(started.origin);
  await secondEngineer.signIn('second-engineer@test.example', testPassword);
  project = await sampleProject(engineer);
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

/** The Experiment limits part of docs/prd/settings.md. */
const sheetLimits = {
  minutesPerTrial: 30,
  tokensPerTrial: 500_000,
  concurrentTrials: 8,
  processors: 4,
  memoryGb: 8,
  diskGb: 20,
  addresses: [],
};

async function setLimits(limits: object = {}): Promise<void> {
  const body = { ...sheetLimits, ...limits };
  expect((await admin.call('POST', '/api/experiment-limits', body)).status).toBe(201);
}

afterEach(async () => {
  await setLimits();
});

const small = { main: ['Recall 01, second model only'] };

const platformDefault = <T>(value: T) => ({
  value,
  source: 'platform default',
  reset: { value, source: 'platform default' },
});
const ownValue = <T>(value: T, reset: T) => ({
  value,
  source: 'this experiment',
  reset: { value: reset, source: 'platform default' },
});

test('each execution setting starts at the platform default, and says so', async () => {
  const { review } = await readExperiment(engineer, await makeDraft(engineer, project, small));

  // The Settings sheet (docs/prd/settings.md), but for the time limit of this platform.
  expect(review.settings).toMatchObject({
    concurrentTrials: platformDefault(4),
    platformFaultRetries: platformDefault(3),
    timeLimitMinutes: platformDefault(12),
    processors: platformDefault(2),
    memoryGb: platformDefault(4),
    diskGb: platformDefault(10),
    addresses: platformDefault([]),
  });
});

/** Saves a draft with other execution settings, and gives the API's answer. */
async function change(who: Visitor, draft: string, execution: object) {
  const { name, plan } = await readExperiment(who, draft);
  const changed = { ...plan, execution: { ...plan.execution, ...execution } };
  return who.call('PUT', draft, { name, plan: changed });
}

const tuned: Partial<Execution> = {
  concurrentTrials: 2,
  platformFaultRetries: 0,
  timeLimitMinutes: 1,
  processors: 0.5,
  memoryGb: 1.5,
  diskGb: 12,
};

test('an execution setting is changed for one experiment, listed, and put back one at a time', async () => {
  const other = await makeDraft(engineer, project, small);
  const draft = await makeDraft(engineer, project, { ...small, execution: tuned });

  const { review, executionDefaults } = await readExperiment(engineer, draft);
  expect(review.settings).toMatchObject({
    concurrentTrials: ownValue(2, 4),
    platformFaultRetries: ownValue(0, 3),
    timeLimitMinutes: ownValue(1, 12),
    processors: ownValue(0.5, 2),
    memoryGb: ownValue(1.5, 4),
    diskGb: ownValue(12, 10),
    addresses: platformDefault([]),
  });
  const words = review.overrides.map((one) => `${one.name}: ${one.value}, was ${one.default}`);
  expect(words).toEqual(
    expect.arrayContaining([
      'Concurrent trials: 2, was 4',
      'Retries after platform faults: 0, was 3',
      'Time limit: 1 minute, was 12 minutes',
      'Processors: 0.5, was 2',
      'Memory: 1.5 GB, was 4 GB',
      'Disk: 12 GB, was 10 GB',
    ]),
  );

  const { timeLimitMinutes } = executionDefaults;
  expect((await change(engineer, draft, { timeLimitMinutes })).status).toBe(200);
  const { settings } = (await readExperiment(engineer, draft)).review;
  expect(settings.timeLimitMinutes).toEqual(platformDefault(12));
  expect(settings.processors).toEqual(ownValue(0.5, 2));

  expect((await readExperiment(engineer, other)).review.settings.processors).toEqual(
    platformDefault(2),
  );
});

test.each([
  [{ concurrentTrials: 0 }, 'Concurrent trials is a whole number of 1 or more'],
  [{ concurrentTrials: 1.5 }, 'Concurrent trials is a whole number of 1 or more'],
  [{ platformFaultRetries: 11 }, 'Retries after platform faults is a whole number from 0 to 10'],
  [{ platformFaultRetries: -1 }, 'Retries after platform faults is a whole number from 0 to 10'],
  [{ timeLimitMinutes: 0 }, 'The time limit must be a number above zero'],
  [{ processors: null }, 'Processors must be a number above zero'],
  [{ processors: 1e-12 }, 'Processors must be at least one billionth of a processor'],
  [{ memoryGb: -1 }, 'Memory must be a number above zero'],
  [{ memoryGb: 1e-12 }, 'Memory must be at least one byte'],
  [{ diskGb: 'much' }, 'Disk must be a number above zero'],
  [{ diskGb: 1e-12 }, 'Disk must be at least one byte'],
])('%o is refused with what it can be', async (execution, reason) => {
  const draft = await makeDraft(engineer, project, small);

  const { status, body } = await change(engineer, draft, execution);

  expect(status).toBe(400);
  expect(JSON.stringify(body)).toContain(reason);
});

test.each([
  [
    { timeLimitMinutes: 30.5 },
    'Minutes per trial: 30.5 asked for, at most 30, set by the platform.',
  ],
  [{ concurrentTrials: 9 }, 'Concurrent trials: 9 asked for, at most 8, set by the platform.'],
  [{ processors: 5 }, 'Processors: 5 asked for, at most 4, set by the platform.'],
  [{ memoryGb: 9 }, 'Memory in GB: 9 asked for, at most 8, set by the platform.'],
  [{ diskGb: 21 }, 'Disk in GB: 21 asked for, at most 20, set by the platform.'],
])('%o is over a limit, and refused with the limit and who set it', async (execution, message) => {
  const draft = await makeDraft(engineer, project, small);
  const before = await readExperiment(engineer, draft);

  expect(await change(engineer, draft, execution)).toMatchObject({
    status: 400,
    body: { message },
  });
  expect(await readExperiment(engineer, draft)).toEqual(before);
});

test('every value over a limit is named at once, with the admin who set each', async () => {
  await setLimits({ minutesPerTrial: 20, processors: 3 });
  const draft = await makeDraft(engineer, project, small);

  expect(await change(engineer, draft, { timeLimitMinutes: 21, processors: 4 })).toMatchObject({
    status: 400,
    body: {
      message:
        'Minutes per trial: 21 asked for, at most 20, set by Mara. Processors: 4 asked for, at most 3, set by Mara.',
    },
  });
  // At the limit is inside it.
  expect((await change(engineer, draft, { timeLimitMinutes: 20, processors: 3 })).status).toBe(200);
});

test("an address that is not on the admin's list is refused with who set the list", async () => {
  await setLimits({ addresses: ['allowed.example', 'shop.example'] });
  const draft = await makeDraft(engineer, project, small);

  expect(await change(engineer, draft, { addresses: ['other.example'] })).toMatchObject({
    status: 400,
    body: { message: 'Outside addresses: other.example is not on the list, set by Mara.' },
  });

  const taken = ['Shop.example.', 'allowed.example', 'shop.example'];
  expect((await change(engineer, draft, { addresses: taken })).status).toBe(200);
  const { review } = await readExperiment(engineer, draft);
  expect(review.settings.addresses).toEqual(ownValue(['allowed.example', 'shop.example'], []));
  expect(review.overrides).toContainEqual({
    setting: 'addresses',
    name: 'Outside addresses',
    value: 'allowed.example, shop.example',
    default: 'Off',
  });
});

/** What keeps a draft from starting because of a limit, on its plan. */
async function blockedBy(draft: string): Promise<string[]> {
  const { readiness, ready } = (await readExperiment(engineer, draft)).review;
  const blocked = readiness.filter(({ state }) => state === 'blocked').map(({ text }) => text);
  expect(ready).toBe(blocked.length === 0);
  return blocked;
}

/** The marks of an experiment in the project's list. */
async function marksInList(address: string): Promise<string[] | undefined> {
  const { body } = await engineer.call('GET', `/api/projects/${project}/experiments`);
  return experimentListSchema.parse(body).find(({ id }) => address.endsWith(id))?.overLimits;
}

test('a lowered limit marks the drafts above it, which cannot start until the value is changed', async () => {
  const draft = await makeDraft(engineer, project, {
    ...small,
    execution: { timeLimitMinutes: 25, memoryGb: 6 },
  });
  const under = await makeDraft(engineer, project, small);
  expect([await blockedBy(draft), await marksInList(draft)]).toEqual([[], []]);

  await setLimits({ minutesPerTrial: 20, memoryGb: 5 });

  const time = 'Minutes per trial: 25 asked for, at most 20, set by Mara';
  const memory = 'Memory in GB: 6 asked for, at most 5, set by Mara';
  expect([await blockedBy(draft), await marksInList(draft)]).toEqual([
    [time, memory],
    [time, memory],
  ]);
  expect([await blockedBy(under), await marksInList(under)]).toEqual([[], []]);
  expect(await engineer.call('POST', `${draft}/start`)).toMatchObject({
    status: 409,
    body: { message: `The plan is not ready. ${time}. ${memory}.` },
  });

  // The rest of the draft can still be saved, and one mark is cleared at a time.
  expect((await change(engineer, draft, { timeLimitMinutes: 20 })).status).toBe(200);
  expect([await blockedBy(draft), await marksInList(draft)]).toEqual([[memory], [memory]]);
  expect(await change(engineer, draft, { memoryGb: 7 })).toMatchObject({ status: 400 });
  expect((await change(engineer, draft, { memoryGb: 5 })).status).toBe(200);
  expect([await blockedBy(draft), await marksInList(draft)]).toEqual([[], []]);
  expect((await engineer.call('POST', `${draft}/start`)).status).toBe(202);
});

test('a lowered token limit marks the drafts whose configs are above it', async () => {
  const draft = await makeDraft(engineer, project, small);
  await setLimits({ tokensPerTrial: 150_000 });

  const reasons = ['House config', 'Second model'].map(
    (name) => `${name} v1. Tokens per trial: 200,000 asked for, at most 150,000, set by Mara`,
  );
  expect(await blockedBy(draft)).toEqual(reasons);
  expect(await marksInList(draft)).toEqual(reasons);
  expect((await engineer.call('POST', `${draft}/start`)).status).toBe(409);

  // A config that comes into a plan is held to the limit too.
  const { name, plan } = await readExperiment(engineer, draft);
  const configs = (await engineer.call('GET', `/api/projects/${project}/configs`)).body;
  const steps = z
    .array(z.object({ name: z.string(), versionId: z.string() }))
    .parse(configs)
    .find((one) => one.name === 'Second build')?.versionId;
  const compared = [...plan.compared, { configVersionId: steps, label: 'New' }];
  expect(await engineer.call('PUT', draft, { name, plan: { ...plan, compared } })).toMatchObject({
    status: 400,
    body: {
      message:
        'Second build v1. Tokens per trial: 200,000 asked for, at most 150,000, set by Mara.',
    },
  });
});

test('a change above a lowered limit is refused even when it looks the same rounded', async () => {
  const draft = await makeDraft(engineer, project, { ...small, execution: { memoryGb: 6 } });
  await setLimits({ memoryGb: 5 });

  expect(await change(engineer, draft, { memoryGb: 6.00000000001 })).toMatchObject({
    status: 400,
    body: { message: 'Memory in GB: 6.00000000001 asked for, at most 5, set by Mara.' },
  });
});

test('a running experiment above a lowered limit keeps its terms and gets no mark', async () => {
  const running = await makeDraft(engineer, project, { ...small, execution: { memoryGb: 6 } });
  await engineer.call('POST', `${running}/start`);
  const before = await readExperiment(engineer, running);

  await setLimits({ memoryGb: 5, tokensPerTrial: 1_000 });

  expect(await readExperiment(engineer, running)).toEqual(before);
  expect(await marksInList(running)).toEqual([]);
  const [trial] = await trialsOf(running);
  expect(trial?.terms).toMatchObject({ memoryGb: 6 });
});

/** Every trial of an experiment as its own route gives it. */
async function trialsOf(address: string) {
  const { body } = await engineer.call('GET', `${address}/trials`);
  return Promise.all(
    experimentTrialsSchema.parse(body).map(async ({ id }) => {
      const read = await engineer.call('GET', `/api/projects/${project}/trials/${id}`);
      return trialSchema.parse(read.body);
    }),
  );
}

test('locking copies the execution settings to every trial as its terms', async () => {
  await setLimits({ addresses: ['allowed.example'] });
  const execution = { ...tuned, addresses: ['allowed.example'] };
  const address = await makeDraft(engineer, project, {
    ...small,
    compared: ['Fewer steps'],
    execution,
  });
  await engineer.call('POST', `${address}/start`);

  const terms = {
    platformFaultRetries: 0,
    timeLimitMinutes: 1,
    processors: 0.5,
    memoryGb: 1.5,
    diskGb: 12,
    addresses: ['allowed.example'],
  };
  const trials = await trialsOf(address);
  expect(Object.fromEntries(trials.map(({ config, terms }) => [config.name, terms]))).toEqual({
    'House config': { ...terms, stepBudget: 30, tokenBudget: 200_000 },
    'Fewer steps': { ...terms, stepBudget: 20, tokenBudget: 200_000 },
  });
});

test("a task that needs a domain the experiment's list lacks is named with the domain", async () => {
  await setLimits({ addresses: ['allowed.example'] });
  const draft = await makeDraft(engineer, project, { main: ['Page fetch'] });

  const text = 'Page fetch needs allowed.example, which is not in the outside addresses';
  const { review } = await readExperiment(engineer, draft);
  expect(review.ready).toBe(false);
  expect(review.readiness).toContainEqual({ state: 'missing', text });
  expect(await engineer.call('POST', `${draft}/start`)).toMatchObject({
    status: 409,
    body: { message: `The plan is not ready. ${text}.` },
  });

  expect((await change(engineer, draft, { addresses: ['allowed.example'] })).status).toBe(200);
  expect((await readExperiment(engineer, draft)).review.ready).toBe(true);

  // The address is taken off the admin's list again.
  await setLimits();
  const gone = 'Outside addresses: allowed.example is not on the list, set by Mara';
  expect(await blockedBy(draft)).toEqual([gone]);
  expect(await marksInList(draft)).toEqual([gone]);
});

test('a task whose network policy is wider than the platform allows is in the readiness list', async () => {
  const draft = await makeDraft(engineer, project, { main: ['Address probe, internet'] });

  expect(await blockedBy(draft)).toEqual([
    'Address probe, internet needs the network policy Internet, and the widest this platform allows is Limited',
  ]);
});

test('even where Internet is available a task cannot open more than an experiment lists', async () => {
  const other = await platform.startApi({ env: { WIDEST_NETWORK_POLICY: 'internet' } });
  try {
    const visitor = new Visitor(other.origin);
    visitor.cookie = engineer.cookie;
    const draft = await makeDraft(visitor, project, { main: ['Address probe, internet'] });
    const text =
      'Address probe, internet needs Internet, which exceeds the list of outside addresses';
    expect((await readExperiment(visitor, draft)).review.readiness).toContainEqual({
      state: 'blocked',
      text,
    });
    expect(await visitor.call('POST', `${draft}/start`)).toMatchObject({
      status: 409,
      body: { message: `The plan is not ready. ${text}.` },
    });
  } finally {
    await other.app.close();
  }
});

test('once the run has started changes outside the spending cap and concurrent trials need a copy', async () => {
  const address = await makeDraft(engineer, project, small);
  const concurrent = `${address}/concurrent-trials`;
  expect(await engineer.call('PUT', concurrent, { concurrentTrials: 2 })).toMatchObject({
    status: 409,
    body: { message: 'The experiment has not started, so it cannot be changed.' },
  });
  await engineer.call('POST', `${address}/start`);
  const locked = await readExperiment(engineer, address);

  for (const execution of [{ timeLimitMinutes: 5 }, { addresses: ['a.example'] }, tuned]) {
    expect(await change(engineer, address, execution)).toMatchObject({
      status: 409,
      body: {
        message: `The plan was locked at ${locked.lock?.at ?? ''}, when the run started. Only the spending cap and concurrent trials can still change. Copy the experiment to change anything else.`,
      },
    });
  }
  expect(await readExperiment(engineer, address)).toEqual(locked);

  expect(await engineer.call('PUT', concurrent, { concurrentTrials: 8 })).toMatchObject({
    status: 200,
    body: { concurrentTrials: 8 },
  });
  const { plan, lock } = await readExperiment(engineer, address);
  // Only the permitted change appears in the current plan. The lock stays intact.
  expect(plan).toEqual({
    ...locked.plan,
    execution: { ...locked.plan.execution, concurrentTrials: 8 },
  });
  expect(lock).toEqual(locked.lock);
});

test('concurrent trials during a run are held to the limit, and are for the owner or an admin', async () => {
  const address = await makeDraft(engineer, project, small);
  await engineer.call('POST', `${address}/start`);
  const change = async (who: Visitor, concurrentTrials: unknown) =>
    who.call('PUT', `${address}/concurrent-trials`, { concurrentTrials });
  await setLimits({ concurrentTrials: 6 });

  expect(await change(engineer, 7)).toMatchObject({
    status: 409,
    body: { message: 'Concurrent trials: 7 asked for, at most 6, set by Mara.' },
  });
  for (const value of [0, 1.5, 'two']) expect((await change(engineer, value)).status).toBe(400);
  expect(await change(secondEngineer, 2)).toMatchObject({
    status: 403,
    body: { message: 'Only the owner or an admin can do this.' },
  });
  expect((await change(admin, 6)).status).toBe(200);
});

test('inspection overrides carry their reset values and lock with the plan', async () => {
  const inspection = {
    traceDetail: 'without_tool_output',
    retainedFiles: 'failed_trials',
    suggestFailureCauses: true,
  } as const;
  const address = await makeDraft(engineer, project, { ...small, inspection });
  const { review, plan, name } = await readExperiment(engineer, address);
  expect(review.settings).toMatchObject({
    traceDetail: ownValue('without_tool_output', 'full'),
    retainedFiles: ownValue('failed_trials', 'every_changed_file'),
    suggestFailureCauses: ownValue(true, false),
  });
  expect(review.overrides.map((o) => o.setting)).toEqual(
    expect.arrayContaining(Object.keys(inspection)),
  );
  expect((await engineer.call('POST', address + '/start', { seed: 7 })).status).toBe(202);
  expect(
    (await engineer.call('PUT', address, { name, plan: { ...plan, inspection: {} } })).status,
  ).toBe(409);
  expect((await readExperiment(engineer, address)).plan.inspection).toEqual(inspection);
});
