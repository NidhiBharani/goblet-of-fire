import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { newPassword, Platform, usePasswordLink, versionsToRun, Visitor } from './platform.js';

const testPassword = newPassword();

/** There is no orchestrator here, so what is started stays as the start left it. */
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
  const { body } = await engineer.call('GET', '/api/session');
  const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
  project = projects[0]?.id ?? '';
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

const small = { main: ['Recall 01, second model only'] };

test('only the owner or an admin starts a draft', async () => {
  const engineers = await makeDraft(engineer, project, small);
  const alsoEngineers = await makeDraft(engineer, project, small);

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
        body: { message: `The plan was locked at ${locked.lock?.at ?? ''}, when the run started.` },
      });
    }
  }
  expect(await readExperiment(engineer, address)).toEqual(locked);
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
  expect(lock?.trials).toEqual({ finished: 0, running: 0, waiting: 24, notScored: 0 });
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
test('publishing a smaller set leaves a run pinned and excludes outside versions from new plans', async () => {
  const running = await makeDraft(admin, project, small);
  await admin.call('POST', running + '/start');
  const before = await readExperiment(admin, running);
  const base = `/api/projects/${project}`;
  const task = z
    .array(z.object({ taskId: z.string() }))
    .parse((await admin.call('GET', base + '/tasks')).body)[0];
  const set = base + '/task-sets/' + project;
  await admin.call('PUT', set + '/tasks', { taskIds: [task?.taskId] });
  const published = await admin.call('POST', set + '/versions', { note: 'Only order total' });
  const { id } = z.object({ id: z.string() }).parse(published.body);
  expect((await readExperiment(admin, running)).taskSetVersion).toEqual(before.taskSetVersion);
  const draft = await makeDraft(admin, project, { main: ['Order total'] });
  expect((await readExperiment(admin, draft)).plan.taskSetVersionId).toBe(id);
  expect(
    (
      await admin.call('PUT', draft, {
        name: 'Outside',
        plan: { ...before.plan, taskSetVersionId: id },
      })
    ).status,
  ).toBe(400);
});
