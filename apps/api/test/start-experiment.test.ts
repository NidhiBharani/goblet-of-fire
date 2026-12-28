import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import {
  newPassword,
  Platform,
  sampleProject,
  usePasswordLink,
  versionsToRun,
  Visitor,
} from './platform.js';

const anyId: unknown = expect.any(String);

const testPassword = newPassword();

/** There is no orchestrator here, so what is started stays as the start left it. */
const anyText: unknown = expect.any(String);
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
let secondEngineer: Visitor;
let project: string;

beforeAll(async () => {
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: testPassword, TEST_TASKS: '1' });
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

const small = { main: ['Recall 01, second model only'] };

test('only the owner or an admin starts a draft', async () => {
  const families = async () =>
    (await admin.call('GET', '/api/model-assignments/families-under-test')).body;
  const engineers = await makeDraft(engineer, project, small);
  const alsoEngineers = await makeDraft(engineer, project, small);

  expect(await families()).toEqual([]);
  expect(await secondEngineer.call('POST', `${engineers}/start`)).toMatchObject({
    status: 403,
    body: { message: 'Only the owner or an admin can do this.' },
  });
  expect(await readExperiment(engineer, engineers)).toMatchObject({ state: 'draft', lock: null });

  expect(await engineer.call('POST', `${engineers}/start`)).toMatchObject({
    status: 202,
    body: { state: 'running' },
  });
  expect((await admin.call('POST', `${alsoEngineers}/start`)).status).toBe(202);
  expect(await families()).toEqual(['deepseek', 'qwen']);
  // Who starts it does not become its owner.
  expect(await readExperiment(engineer, alsoEngineers)).toMatchObject({
    state: 'running',
    owner: { name: 'Engineer' },
  });
});

test('a plan that is not ready is refused with the readiness list, and stays a draft', async () => {
  const draft = await makeDraft(engineer, project, { ...small, compared: [] });
  const { review } = await readExperiment(engineer, draft);

  expect(await engineer.call('POST', `${draft}/start`)).toMatchObject({
    status: 409,
    body: {
      message: 'The plan is not ready. No config to compare with the baseline.',
      readiness: review.readiness,
    },
  });
  expect(review.readiness).toContainEqual({
    state: 'missing',
    text: 'No config to compare with the baseline',
  });
  expect(await readExperiment(engineer, draft)).toMatchObject({ state: 'draft', lock: null });
});

test('an experiment is started once, also when it is asked for twice at once', async () => {
  const address = await makeDraft(engineer, project, small);

  const answers = await Promise.all([1, 2].map(() => engineer.call('POST', `${address}/start`)));

  expect(answers.map(({ status }) => status).sort()).toEqual([202, 409]);
  const again = await engineer.call('POST', `${address}/start`);
  expect(again).toMatchObject({ status: 409, body: { message: 'The run has already started.' } });
  expect((await readExperiment(engineer, address)).lock?.runs).toHaveLength(2);
});

test('the lock keeps its time, and no part of the plan changes after it', async () => {
  const before = Date.now();
  const plan = {
    main: ['Recall 01, second model only', 'Recall 11, both models'],
    other: ['Report 12, neither model'],
    compared: ['Second model', 'Second build'],
  };
  const address = await makeDraft(engineer, project, plan);
  await engineer.call('POST', `${address}/start`);
  const locked = await readExperiment(engineer, address);

  const lockedAt = Date.parse(locked.lock?.at ?? '');
  expect(lockedAt).toBeGreaterThanOrEqual(before);
  expect(lockedAt).toBeLessThanOrEqual(Date.now());
  expect(locked.lock).toMatchObject({ plannedComparisons: 2 });

  const changes = {
    baseline: { baselineId: null },
    configs: { compared: locked.plan.compared.slice(1) },
    tasks: { tasks: locked.plan.tasks.slice(1) },
    'main tasks': { tasks: locked.plan.tasks.map((one) => ({ ...one, main: true })) },
    trials: { trialsPerTask: { main: 9, other: 9 } },
    hypothesis: { hypothesis: 'Another question.' },
  };
  for (const visitor of [engineer, admin]) {
    for (const [part, change] of Object.entries(changes)) {
      const body = { name: locked.name, plan: { ...locked.plan, ...change } };
      expect(await visitor.call('PUT', address, body), part).toMatchObject({
        status: 409,
        body: {
          message: `The plan was locked at ${locked.lock?.at ?? ''}, when the run started. Only the spending cap and concurrent trials can still change. Copy the experiment to change anything else.`,
        },
      });
    }
  }
  expect(await readExperiment(engineer, address)).toEqual(locked);
});

test('the run events begin with the start, and a draft has none', async () => {
  const address = await makeDraft(engineer, project, small);
  const events = async () => engineer.call('GET', `${address}/run-events`);
  expect(await events()).toEqual({ status: 200, body: [] });

  await engineer.call('POST', `${address}/start`);

  const { lock } = await readExperiment(engineer, address);
  expect(await events()).toEqual({
    status: 200,
    body: [{ type: 'started', id: anyId, at: lock?.at, by: 'Engineer' }],
  });
});

test('there is a run for each config, numbered within the project', async () => {
  const [first, second] = [
    await makeDraft(engineer, project, small),
    await makeDraft(engineer, project, { ...small, compared: ['Second model', 'Second build'] }),
  ];
  await engineer.call('POST', `${first}/start`);
  await engineer.call('POST', `${second}/start`);

  const one = await readExperiment(engineer, first);
  const other = await readExperiment(engineer, second);
  const runs = [one, other].map(({ lock }) => lock?.runs ?? []);
  // In the order of the plan, the baseline first.
  expect(runs.map((of) => of.map(({ configVersionId }) => configVersionId))).toEqual(
    [one, other].map(({ plan }) => [
      plan.baselineId,
      ...plan.compared.map(({ configVersionId }) => configVersionId),
    ]),
  );
  const numbers = runs.flat().map(({ number }) => number);
  const [lowest = 0] = numbers;
  expect(numbers).toEqual([0, 1, 2, 3, 4].map((more) => lowest + more));
});

test('a design larger than the grading service takes has no statistical calibration, and a draft has none yet', async () => {
  // At most 1,000 trials per main task.
  const trialsPerTask = { main: 1_001, other: 1 };
  const address = await makeDraft(engineer, project, { ...small, trialsPerTask });
  const read = async () => engineer.call('GET', `${address}/statistical-calibration`);

  expect(await read()).toMatchObject({
    status: 409,
    body: { message: 'The plan is not locked, so its design can still change.' },
  });
  await engineer.call('POST', `${address}/start`);
  expect(await read()).toEqual({ status: 200, body: { state: 'too_large' } });
});

test('the settings applied wait for the last trial, and a draft has nothing to check', async () => {
  const address = await makeDraft(engineer, project, small);
  const read = async () => engineer.call('GET', `${address}/validity`);

  expect(await read()).toMatchObject({
    status: 409,
    body: { message: 'The plan is not locked, so nothing has run.' },
  });
  await engineer.call('POST', `${address}/start`);
  const { plan } = await readExperiment(engineer, address);
  expect(await read()).toMatchObject({
    status: 200,
    body: { settings: null, judge: null, tasks: { total: plan.tasks.length } },
  });
});

async function readTrials(address: string) {
  const { status, body } = await engineer.call('GET', `${address}/trials`);
  expect(status).toBe(200);
  return experimentTrialsSchema.parse(body);
}

/** 3 configs on 2 main tasks x 3 trials and 1 other task x 2 trials: 8 rounds, 24 trials. */
const mixed = {
  main: ['Recall 01, second model only', 'Recall 11, both models'],
  other: ['Report 12, neither model'],
  compared: ['Second model', 'Second build'],
  trialsPerTask: { main: 3, other: 2 },
};

test('every config gets the same tasks and the same number of trials, each tied to its run and versions', async () => {
  const address = await makeDraft(engineer, project, mixed);
  await engineer.call('POST', `${address}/start`);
  const { plan, lock } = await readExperiment(engineer, address);
  const trials = await readTrials(address);

  expect(trials).toHaveLength(24);
  expect(lock?.trials).toEqual({
    finished: 0,
    running: 0,
    waiting: 24,
    notScored: 0,
    cancelled: 0,
  });
  const expected = plan.tasks.flatMap(({ taskVersionId, main }) =>
    (main ? [1, 2, 3] : [1, 2]).map((index) => `${taskVersionId} ${String(index)}`),
  );
  for (const { number, configVersionId } of lock?.runs ?? []) {
    const own = trials.filter(({ runNumber }) => runNumber === number);
    expect(new Set(own.map((trial) => trial.configVersionId))).toEqual(new Set([configVersionId]));
    const planned = own.map(({ taskVersionId, index }) => `${taskVersionId} ${String(index)}`);
    expect(planned.sort()).toEqual([...expected].sort());
  }

  const [trial] = trials;
  if (!trial) throw new Error('There are no trials');
  const read = await engineer.call('GET', `/api/projects/${project}/trials/${trial.id}`);
  expect(read).toMatchObject({
    status: 200,
    body: {
      index: trial.index,
      state: 'planned',
      config: { versionId: trial.configVersionId },
      task: { versionId: trial.taskVersionId },
      // The defaults of the Settings sheet.
      terms: {
        timeLimitMinutes: 10,
        processors: 2,
        memoryGb: 4,
        diskGb: 10,
        platformFaultRetries: 3,
      },
      run: {
        number: trial.runNumber,
        place: 1,
        experiment: { id: address.split('/').at(-1), name: 'Second model' },
      },
    },
  });
});

test('every round holds each config once, on one task and trial number, and the rounds are shuffled', async () => {
  const address = await makeDraft(engineer, project, mixed);
  await engineer.call('POST', `${address}/start`, { seed: 7 });
  const { plan } = await readExperiment(engineer, address);
  const trials = await readTrials(address);

  expect(trials.map(({ place }) => place)).toEqual(Array.from({ length: 24 }, (_, at) => at + 1));
  const rounds = Array.from({ length: 8 }, (_, at) => trials.slice(at * 3, at * 3 + 3));
  rounds.forEach((round, at) => {
    expect(new Set(round.map(({ configVersionId }) => configVersionId)).size).toBe(3);
    const same = round.map(({ taskVersionId, index }) => `${taskVersionId} ${String(index)}`);
    expect(new Set(same).size).toBe(1);
    expect(round.map((trial) => trial.round)).toEqual([at + 1, at + 1, at + 1]);
  });
  // Neither the configs within a round nor the rounds stay in the order of the plan.
  const orders = rounds.map((round) => round.map(({ configVersionId }) => configVersionId).join());
  expect(new Set(orders).size).toBeGreaterThan(1);
  const inPlan = plan.tasks.map(({ taskVersionId }) => taskVersionId);
  const tasksInOrder = rounds.map(([first]) => inPlan.indexOf(first?.taskVersionId ?? ''));
  expect(tasksInOrder).not.toEqual([...tasksInOrder].sort());
});

test('the same seed gives the same order, and another seed another', async () => {
  const orderWith = async (body?: object) => {
    const address = await makeDraft(engineer, project, mixed);
    const { status } = await engineer.call('POST', `${address}/start`, body);
    expect(status).toBe(202);
    const order = (await readTrials(address)).map(({ configVersionId, taskVersionId, index }) =>
      [configVersionId, taskVersionId, index].join(),
    );
    return { order, seed: (await readExperiment(engineer, address)).lock?.seed };
  };
  const first = await orderWith({ seed: 2026 });

  expect(first.seed).toBe(2026);
  expect(await orderWith({ seed: 2026 })).toEqual(first);
  expect((await orderWith({ seed: 2027 })).order).not.toEqual(first.order);
  // The platform draws one when none is asked for, and that one gives its order again too.
  const drawn = await orderWith();
  expect(await orderWith({ seed: drawn.seed })).toEqual(drawn);
});

test.each([-1, 1.5, 2 ** 31, 'seven'])('%s is no seed', async (seed) => {
  const address = await makeDraft(engineer, project, small);
  expect((await engineer.call('POST', `${address}/start`, { seed })).status).toBe(400);
});

test('a trial started from a task is in no run and no experiment, and counts by itself', async () => {
  const task = 'Recall 02, second model only';
  const address = await makeDraft(engineer, project, { main: [task] });
  await engineer.call('POST', `${address}/start`);
  const versions = await versionsToRun(engineer, project, task);
  const { body } = await engineer.call('POST', `/api/projects/${project}/trials`, versions);
  const { id } = z.object({ id: z.string() }).parse(body);

  const read = await engineer.call('GET', `/api/projects/${project}/trials/${id}`);
  expect(read.body).toMatchObject({ index: 1, state: 'queued', run: null });
  expect((await readTrials(address)).map((trial) => trial.id)).not.toContain(id);
  expect((await readExperiment(engineer, address)).lock?.trials).toMatchObject({ waiting: 2 });
});

test('a task that needs a wider network than the platform allows keeps the plan from starting', async () => {
  const address = await makeDraft(engineer, project, { main: ['Address probe, limited'] });

  expect(await engineer.call('POST', `${address}/start`)).toMatchObject({
    status: 409,
    body: {
      message:
        'The plan is not ready. Address probe, limited needs the network policy Limited, and the widest this platform allows is No internet.',
    },
  });
  // The plan says so before anyone tries.
  expect(await readExperiment(engineer, address)).toMatchObject({
    state: 'draft',
    review: { ready: false },
  });
});

test('a plan with more trials than can be written at once is refused', async () => {
  // 2 configs x 1 task x 10,001 trials.
  const trialsPerTask = { main: 10_001, other: 1 };
  const address = await makeDraft(engineer, project, { ...small, trialsPerTask });

  expect(await engineer.call('POST', `${address}/start`)).toMatchObject({
    status: 409,
    body: {
      message: 'The plan is not ready. It has 20,002 trials, and at most 20,000 can start at once.',
    },
  });
});

test('a verdict for one agent needs ten of its own main tasks and adds one comparison at lock', async () => {
  const main = Array.from(
    { length: 10 },
    (_, index) => `Recall ${String(index + 1).padStart(2, '0')}, second model only`,
  );
  const address = await makeDraft(engineer, project, {
    main: [...main, 'Report 12, neither model'],
    other: ['Recall 11, both models'],
  });
  const { name, plan, review } = await readExperiment(engineer, address);
  const [shop, code] = plan.agentIds;
  expect(review).toMatchObject({ eligibleAgentIds: [shop] });
  const save = (verdictAgentIds: (string | undefined)[], tasks = plan.tasks) =>
    engineer.call('PUT', address, {
      name,
      plan: {
        ...plan,
        tasks,
        compared: plan.compared.map((one) => ({ ...one, verdictAgentIds })),
      },
    });
  const nine = plan.tasks.slice(1);
  expect((await save([shop], nine)).status).toBe(400);
  expect((await save([code])).status).toBe(400);
  expect((await save([shop, shop])).status).toBe(400);
  expect((await save([shop])).status).toBe(200);
  expect(await engineer.call('POST', `${address}/start`)).toMatchObject({
    status: 202,
    body: {
      plan: { compared: [{ verdictAgentIds: [shop] }] },
      lock: { plannedComparisons: 2 },
    },
  });
  expect((await save([])).status).toBe(409);
});

test('locked comparisons name what changed, what was held constant and when the cause cannot be isolated', async () => {
  const address = await makeDraft(engineer, project, {
    ...small,
    compared: ['Second model', 'Second model and build'],
  });
  await engineer.call('POST', `${address}/start`);
  const { review } = await readExperiment(engineer, address);
  const settings = [
    'temperature',
    'thinkingEffort',
    'maxOutputTokens',
    'stepBudget',
    'tokenBudget',
    'memoryMode',
    'skills',
    'tools',
    'profiles',
  ];
  expect(review.comparisons).toMatchObject([
    {
      differences: ['model'],
      heldConstant: ['harness', 'harnessVersion', ...settings],
      warning: null,
    },
    {
      differences: ['harnessVersion', 'model'],
      heldConstant: ['harness', ...settings],
      warning: 'Several things changed, so the cause cannot be isolated.',
    },
  ]);
});

test('an exploratory pair gives no figures before completion and accepts no instructions to award a verdict', async () => {
  const address = await makeDraft(engineer, project, {
    ...small,
    compared: ['Second model', 'Second build'],
  });
  const { plan } = await readExperiment(engineer, address);
  const [one, two] = plan.compared.map(({ configVersionId }) => configVersionId);
  const pair = `${address}/results/exploratory?baselineId=${one ?? ''}&configVersionId=${two ?? ''}`;
  expect((await engineer.call('GET', pair)).status).toBe(409);
  await engineer.call('POST', `${address}/start`);
  expect((await engineer.call('GET', pair)).status).toBe(409);
  expect((await engineer.call('GET', `${pair}&exploratory=false`)).status).toBe(400);
});

test('the locked grid counts tasks by agent, by distinct grader or by what each task measures', async () => {
  for (const groupBy of ['agent', 'grader', 'measure', 'off'] as const) {
    const address = await makeDraft(engineer, project, {
      main: ['Slow check', 'Missing price'],
      other: ['Recall 11, both models'],
      analysis: { groupBy },
    });
    await engineer.call('POST', `${address}/start`);
    const { plan, lock } = await readExperiment(engineer, address);
    const [tester, shop] = plan.agentIds;
    const expected = {
      agent: [
        { group: tester, tasks: 2, mainTasks: 2 },
        { group: shop, tasks: 1, mainTasks: 0 },
      ],
      measure: [
        { group: 'control', tasks: 2, mainTasks: 2 },
        { group: 'memory', tasks: 1, mainTasks: 0 },
      ],
      // Slow check has two checks of this type, but is still one task.
      grader: [{ group: 'final_answer_matches', tasks: 3, mainTasks: 2 }],
      off: [],
    };
    expect(lock).toMatchObject({
      groups: expected[groupBy].map((one) => ({ ...one, grouping: groupBy })),
    });
  }
});

test('a start needs a cap, and without every price only a token cap will do', async () => {
  const address = await makeDraft(engineer, project, small);
  const { name, plan } = await readExperiment(engineer, address);
  const save = async (spendingCap: unknown) =>
    engineer.call('PUT', address, {
      name,
      plan: { ...plan, execution: { spendingCap } },
    });
  const start = async () => engineer.call('POST', address + '/start');
  expect(await save(null)).toMatchObject({ status: 200, body: { review: { ready: false } } });
  const noCap = await start();
  expect(noCap.status).toBe(409);
  expect(noCap.body).toHaveProperty('message', expect.stringContaining('Set a spending cap'));
  expect(await save({ unit: 'usd', amount: 10 })).toMatchObject({ status: 200 });
  const noPrice = await start();
  expect(noPrice.status).toBe(409);
  expect(noPrice.body).toHaveProperty(
    'readiness',
    expect.arrayContaining([
      {
        state: 'missing',
        text: 'Enter a price for deepseek-v4-pro and qwen4-max or accept a cap in tokens',
      },
    ]),
  );
  for (const cap of [
    { unit: 'usd', amount: 0 },
    { unit: 'tokens', amount: 1.5 },
  ]) {
    expect((await save(cap)).status).toBe(400);
  }
  expect(await save({ unit: 'tokens', amount: 100 })).toMatchObject({ status: 200 });
  expect((await start()).status).toBe(202);
});

test('the estimate prices each config and shows the arithmetic for the whole plan', async () => {
  const address = await makeDraft(engineer, project, mixed);
  const { name, plan } = await readExperiment(engineer, address);
  const { body } = await engineer.call('GET', '/api/model-entries');
  const models = z.array(z.object({ id: z.string(), name: z.string() })).parse(body);
  const priceOf = (inputUsdPerMillion: number) => ({ inputUsdPerMillion, outputUsdPerMillion: 5 });
  const prices = Object.fromEntries(
    models.map(({ name, id }) => [id, priceOf(name === 'qwen4-max' ? 3 : 1)]),
  );
  // Eight trials per config. The two builds of the first model each cost
  // 8 x (50,000 x 1 + 10,000 x 5)/1M = $0.80. The second model costs $1.60.
  const execution = { spendingCap: { unit: 'usd', amount: 10 }, concurrentTrials: 2 };
  const save = async (changes: object) =>
    engineer.call('PUT', address, { name, plan: { ...plan, execution, prices, ...changes } });
  expect(await save({})).toMatchObject({
    status: 200,
    body: {
      review: { ready: true },
      estimate: {
        configs: [
          {
            trials: 8,
            costUsd: 0.8,
            formula: '(2 × 3 + 1 × 2) × (50000 × $1 + 10000 × $5) / 1000000',
          },
          { trials: 8, costUsd: 1.6 },
          { trials: 8, costUsd: 0.8 },
        ],
        costUsd: 3.2,
        tokens: 1440000,
        seconds: 855,
        costFormula: '$0.8 + $1.6 + $0.8',
        timeFormula: '(8 × 71.25 + 8 × 71.25 + 8 × 71.25) / 2',
      },
    },
  });
  // Only the two builds, one task each, one trial each, back to four at once.
  expect(
    await save({
      tasks: plan.tasks.slice(0, 1),
      compared: plan.compared.slice(1),
      trialsPerTask: { main: 1, other: 1 },
      execution: { ...execution, concurrentTrials: 4 },
      prices: Object.fromEntries(models.map(({ id }) => [id, priceOf(2)])),
    }),
  ).toMatchObject({
    status: 200,
    body: { estimate: { costUsd: 0.3, seconds: 35.625 } },
  });
  expect(await save({ prices: {} })).toMatchObject({
    status: 200,
    body: { estimate: { costUsd: null } },
  });
});

test('a draft gives the inputs for estimates of unsaved choices and the lock keeps the original estimate', async () => {
  const address = await makeDraft(engineer, project, small);
  const draft = await engineer.call('GET', address);
  // There are no earlier finished trials in this project.
  expect(draft.body).toMatchObject({
    trialAverages: {},
    estimate: { tokens: 120000, costUsd: null, seconds: 35.625 },
  });
  const locked = await engineer.call('POST', address + '/start');
  expect(locked.body).toMatchObject({ trialAverages: null });
  const changed = await engineer.call('PUT', address + '/concurrent-trials', {
    concurrentTrials: 1,
  });
  expect(changed.body).toMatchObject({ estimate: { seconds: 35.625 }, concurrentTrials: 1 });
  // Two waiting trials at 71.25 seconds each, now in one place.
  expect((await engineer.call('GET', address + '/progress')).body).toMatchObject({
    remainingMs: 142500,
  });
});

test('a saved plan and the single trial both recheck a family edit before starting', async () => {
  const path = '/api/capability-entries/model_family/deepseek/versions';
  const draft = await makeDraft(engineer, project, small);
  const versions = await versionsToRun(admin, project);
  const first = z
    .array(z.object({ entry: z.looseObject({ settings: z.record(z.string(), z.json()) }) }))
    .parse((await admin.call('GET', path)).body)[0];
  if (!first) throw new Error('Missing family');
  const entry = {
    ...first.entry,
    settings: { ...first.entry.settings, tool_calls: { support: 'unknown' } },
  };
  const edit = await admin.call('POST', path, {
    baseNumber: 1,
    entry,
    reason: 'Tool calls under review',
  });
  expect(edit.status).toBe(201);
  try {
    const after = await readExperiment(engineer, draft);
    expect(after.review.ready).toBe(false);
    expect(after.review.readiness.map((r) => r.text).join()).toContain(
      'Tool calls — deepseek-v4-pro',
    );
    const refusals: unknown = expect.arrayContaining([
      expect.objectContaining({ setting: 'toolCalls', instead: anyText }),
    ]);
    const refusal = { status: 400, body: { refusals } };
    expect(await engineer.call('POST', draft + '/start')).toMatchObject(refusal);
    expect(
      await engineer.call('POST', '/api/projects/' + project + '/trials', versions),
    ).toMatchObject(refusal);
    expect((await readExperiment(engineer, draft)).state).toBe('draft');
  } finally {
    expect(
      (
        await admin.call('POST', path, {
          baseNumber: 2,
          entry: first.entry,
          reason: 'Restore family support',
        })
      ).status,
    ).toBe(201);
  }
});
test('reordering keeps every task in its own set and publishes only the previewed order', async () => {
  const running = await makeDraft(admin, project, small);
  await admin.call('POST', running + '/start');
  const pinned = (await readExperiment(admin, running)).taskSetVersion;
  const sample = '/api/projects/' + project;
  const read = async (path: string) => (await admin.call('GET', path)).body;
  const make = async (path: string, body: unknown) => (await admin.call('POST', path, body)).body;
  const sets = sample + '/task-sets';
  const set = sets + '/' + project;
  const snapshot = z.object({ taskVersionIds: z.string().array() });
  const before = snapshot.parse(await read(set + '/changes')).taskVersionIds;
  expect(before.length).toBeGreaterThan(1);
  const previous = snapshot.array().parse(await read(set + '/versions'))[0];
  const order =
    z
      .object({ taskIds: z.string().array() })
      .array()
      .parse(await read(sets))[0]?.taskIds ?? [];
  const { id } = z.object({ id: z.string() }).parse(await make(sets, { name: 'Separate' }));
  const other = z
    .object({ taskId: z.string() })
    .parse(
      await make(sample + '/tasks', {
        key: 'TOTAL',
        name: 'Total',
        tags: { focus: 'Math', measures: 'skill' },
        taskSetId: id,
      }),
    );
  expect((await admin.call('POST', sets, { name: 'Shared', taskIds: order })).status).toBe(400);
  for (const taskIds of [order.slice(1), [...order, other.taskId]]) {
    expect((await admin.call('PUT', set + '/tasks', { taskIds })).status).toBe(409);
  }
  expect(await read(set + '/changes')).toMatchObject({ taskVersionIds: before });
  await admin.call('PUT', set + '/tasks', { taskIds: order.toReversed() });
  const taskVersionIds = before.toReversed();
  expect(await read(set + '/changes')).toMatchObject({ taskVersionIds, reordered: true });
  expect(
    z
      .object({ taskId: z.string() })
      .array()
      .parse(await read(sample + '/tasks?taskSetId=' + project))
      .map((t) => t.taskId),
  ).toEqual(order.toReversed());
  const versions = set + '/versions';
  const note = 'Reverse order';
  expect((await admin.call('POST', versions, { taskVersionIds: before, note })).status).toBe(409);
  const published = await make(versions, { taskVersionIds, note });
  expect(published).toMatchObject({ taskVersionIds });
  await admin.call('PUT', set + '/tasks', { taskIds: order });
  const history = snapshot.array().parse(await read(versions));
  expect(history[0]).toEqual({ taskVersionIds });
  expect(history[1]).toEqual(previous);
  expect((await readExperiment(admin, running)).taskSetVersion).toEqual(pinned);
  const draft = await makeDraft(admin, project, { main: ['Order total'] });
  const { plan } = await readExperiment(admin, draft);
  expect(plan.taskSetVersionId).toBe(z.object({ id: z.string() }).parse(published).id);
  const outside = taskVersionIds[0];
  const firstSet = z
    .array(z.object({ id: z.string() }))
    .parse(await read(versions))
    .at(-1);
  expect(
    (
      await admin.call('PUT', draft, {
        name: 'Outside',
        plan: {
          ...plan,
          taskSetVersionId: firstSet?.id,
          tasks: [{ taskVersionId: outside, main: true }],
        },
      })
    ).status,
  ).toBe(400);
});

test('a duration estimate cannot use more places than the workers have', async () => {
  const draft = await makeDraft(engineer, project, {
    main: ['Order total'],
    execution: { concurrentTrials: 8 },
  });
  const { estimate } = await readExperiment(engineer, draft);
  expect(estimate).toMatchObject({
    effectiveConcurrency: 4,
    seconds: 35.625,
    timeFormula: '(1 × 71.25 + 1 × 71.25) / 4',
  });
});
