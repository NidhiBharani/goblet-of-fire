import { once } from 'node:events';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { Visitor, type StartedApi, startApi } from './platform.js';
import { startGradingService, type RunningService } from './services.js';

// The simulations run alongside other whole-platform projects on shared workers.
vi.setConfig({ testTimeout: 240_000 });
let api: StartedApi;
let grading: RunningService;
let admin: Visitor;
let project: string;

beforeAll(async () => {
  grading = await startGradingService();
  api = await startApi({ GRADING_URL: grading.url });
  ({ admin } = api);
  project = '/api/projects/' + api.projectId;
});

afterAll(async () => {
  await Promise.all([api.stop(), grading.stop()]);
});

/** The design of the Run size sheet (docs/prd/run-size.md): a baseline and three other configs. */
const runSize = {
  baselinePassRate: '0.95',
  expectedPassRate: '0.99',
  trials: '5',
  mainTasks: '32',
  comparedConfigs: '3',
};

const sizeSchema = z.object({
  request: z.record(z.string(), z.number()),
  result: z.looseObject({
    simulated: z.looseObject({ main_tasks: z.string(), tasks_required: z.number() }),
  }),
});

const aNumber: unknown = expect.any(Number);

const ask = async (changes: Record<string, string> = {}, who = admin) =>
  who.call(
    'GET',
    `${project}/sample-size?${String(new URLSearchParams({ ...runSize, ...changes }))}`,
  );

async function sizeOf(changes: Record<string, string> = {}) {
  const { status, body } = await ask(changes);
  expect(status).toBe(200);
  return sizeSchema.parse(body);
}

test('the tasks required are those of the grading service, with the figures of the Run size sheet beside', async () => {
  const { request, result } = await sizeOf();

  expect(request).toMatchObject({
    tasks: 32,
    trials: 5,
    configs: 4,
    comparisons: 3,
    baseline_pass_rate: 0.95,
    expected_pass_rate: 0.99,
    variation: 0.2,
    level: 0.95,
  });
  expect(result).toMatchObject({
    trials_to_run: 640,
    simulated: { main_tasks: 'too_few' },
    approximation: {
      detectable: false,
      tasks_required: 337,
      tasks_required_with_twice_the_trials: 299,
      tasks_required_with_half_the_variation: 141,
      largest_hidden_difference: 0.09375,
    },
  });
  const answer = await fetch(`${grading.url}/sample-size`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  expect(result).toEqual(await answer.json());
});

test('a plan with enough main tasks is sufficient, and one with too few has a gap it could detect', async () => {
  // Memory lifts its tasks from 20% to 80%, a design the sheet finds every time with 12 tasks.
  const memory = { baselinePassRate: '0.2', expectedPassRate: '0.8' };
  const enough = await sizeOf({ ...memory, mainTasks: '12' });
  const tooFew = await sizeOf({ ...memory, expectedPassRate: '0.3', mainTasks: '12' });

  expect(enough.result.simulated).toMatchObject({ main_tasks: 'sufficient', detectable_gap: null });
  expect(tooFew.result.simulated).toMatchObject({
    main_tasks: 'too_few',
    detectable_gap: { pass_rate: aNumber, difference: aNumber },
  });
});

test('one more compared config never lowers the tasks required', async () => {
  const required: number[] = [];
  for (const comparedConfigs of ['0', '1', '2', '3']) {
    // With no main task there is no gap to look for, which takes most of the time.
    const { result } = await sizeOf({ mainTasks: '0', comparedConfigs });
    required.push(result.simulated.tasks_required);
  }

  // Until a config is chosen, the plan is read as having one.
  expect(required[0]).toBe(required[1]);
  expect(required).toEqual(required.toSorted((a, b) => a - b));
  expect(required[3]).toBeGreaterThan(required[1] ?? Infinity);
});

test('what is no pass rate or number of trials is refused with the reason', async () => {
  for (const [changes, message] of [
    [{ baselinePassRate: '95' }, 'Enter a baseline pass rate from 0 to 100%'],
    [{ expectedPassRate: '' }, 'Enter an expected pass rate from 0 to 100%'],
    [{ trials: '1.5' }, 'Enter a whole number of trials from 1 to 1,000'],
    [{ mainTasks: '2001' }, 'Sample sizes are worked out for up to 2,000 main tasks'],
  ] as const) {
    const { status, body } = await ask(changes);
    expect(status).toBe(400);
    expect(JSON.stringify(body)).toContain(message);
  }
});

/** A draft of its own, and the plan it starts with. */
async function newDraft(who = admin): Promise<{ address: string; plan: object }> {
  const made = await who.call('POST', `${project}/experiments`, { name: 'Sized' });
  const address = `${project}/experiments/${z.object({ id: z.string() }).parse(made.body).id}`;
  const { body } = await who.call('GET', address);
  return { address, plan: z.object({ plan: z.looseObject({}) }).parse(body).plan };
}

test('the chosen trials per task are saved with the plan, with what was asked, the answer and the reason', async () => {
  const { address, plan } = await newDraft();
  expect(plan).toMatchObject({ sampleSize: null });
  const { body: answer } = await ask({ trials: '8' });
  const sampleSize = { ...sizeSchema.parse(answer), reason: 'More trials save few tasks.' };
  const sized = { ...plan, trialsPerTask: { main: 8, other: 5 }, sampleSize };

  const saved = await admin.call('PUT', address, { name: 'Sized', plan: sized });

  expect(saved).toMatchObject({ status: 200, body: { plan: sized } });
  expect(sampleSize.request).toMatchObject({ trials: 8 });
  expect(await admin.call('GET', address)).toEqual(saved);
});

test('a chosen number of trials without a reason, or without a whole answer, is refused', async () => {
  const { address, plan } = await newDraft();
  const { request, result } = sizeSchema.parse((await ask()).body);

  for (const [sampleSize, message] of [
    [{ request, result, reason: ' ' }, 'Write why this number of trials was chosen'],
    [{ request, result: {}, reason: 'Enough' }, 'This is no sample size answer'],
    [{ request: {}, result, reason: 'Enough' }, 'This is no sample size request'],
  ] as const) {
    const body = await admin.ok(400, 'PUT', address, {
      name: 'Sized',
      plan: { ...plan, sampleSize },
    });
    expect(JSON.stringify(body)).toContain(message);
  }
  expect((await admin.call('GET', address)).body).toMatchObject({ plan: { sampleSize: null } });
});

test('a plan from before the planner is read as having no chosen number of trials', async () => {
  const { address, plan } = await newDraft();
  const older = Object.fromEntries(Object.entries(plan).filter(([part]) => part !== 'sampleSize'));

  const saved = await admin.call('PUT', address, { name: 'Older', plan: older });

  expect(saved).toMatchObject({ status: 200, body: { plan: { ...older, sampleSize: null } } });
});

test('without the grading service only the planner fails, and says so', async () => {
  const { app: cutOff, origin } = await api.platform.startApi({
    env: { GRADING_URL: 'http://127.0.0.1:1' },
  });
  try {
    const visitor = new Visitor(origin);
    visitor.cookie = admin.cookie;

    expect(await ask({}, visitor)).toMatchObject({
      status: 503,
      body: { notReachable: 'grading-service' },
    });

    const { address, plan } = await newDraft(visitor);
    const saved = await visitor.call('PUT', address, { name: 'Still saved', plan });
    expect(saved).toMatchObject({ status: 200, body: { name: 'Still saved' } });
  } finally {
    await cutOff.close();
  }
});

test('the same question is worked out once, and another one again', async () => {
  // Passes each question on to the grading service, and counts them.
  let asked = 0;
  const counter = createServer((request, response) => {
    asked += 1;
    void (async () => {
      const answer = await fetch(new URL(request.url ?? '', grading.url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: await text(request),
      });
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(await answer.text());
    })();
  });
  await once(counter.listen(0, '127.0.0.1'), 'listening');
  const { port } = z.object({ port: z.number() }).parse(counter.address());
  const { app, origin } = await api.platform.startApi({
    env: { GRADING_URL: `http://127.0.0.1:${String(port)}` },
  });
  try {
    const visitor = new Visitor(origin);
    visitor.cookie = admin.cookie;
    const [first, second] = await Promise.all([ask({}, visitor), ask({}, visitor)]);
    expect(first).toMatchObject({ status: 200 });
    expect(second).toEqual(first);
    expect(await ask({}, visitor)).toEqual(first);
    expect(asked).toBe(1);
    expect(await ask({ mainTasks: '33' }, visitor)).not.toEqual(first);
    expect(asked).toBe(2);
  } finally {
    await app.close();
    counter.close();
  }
});

test('three pairs over three runs need 480 trials at five trials on each of 32 tasks', async () => {
  const { request, result } = await sizeOf({ comparedConfigs: '2', plannedComparisons: '3' });
  expect(request).toMatchObject({ configs: 3, comparisons: 3 });
  expect(result).toMatchObject({ trials_to_run: 480, approximation: { tasks_required: 337 } });
});
