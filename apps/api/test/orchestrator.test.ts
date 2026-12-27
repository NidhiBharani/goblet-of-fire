import { judgeFault } from '../src/orchestrator/trial-grader.js';
import { scriptHarness } from './platform.js';
import {
  validationSchema,
  privateDraftSchema,
  taskVersionSchema,
} from '../src/tasks/task.schema.js';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
import { statusSchema } from '../src/status/status.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import {
  fourAttempts,
  lastAttempt,
  oneAttempt,
  outcome,
  toolOutput,
  typesIn,
  usesATool,
} from './trial-answers.js';
import { docker, waitToConnect, WholePlatform } from './whole-platform.js';

const anyTime: unknown = expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/);

let platform: WholePlatform;

beforeAll(async () => {
  // The gateway's tries at a provider that is away are its own tests' business.
  platform = await WholePlatform.start({ RETRY_WAIT_SECONDS: '0.1' });
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

describe('with the default limits', () => {
  test('a started trial runs in its own container, is graded and passes', async () => {
    const trial = await platform.runTrial('Order total');

    expect(trial).toMatchObject({
      memoryUnavailable: scriptHarness().capabilities.settings['memory_mode']?.reason,
      state: 'graded',
      result: 'passed',
      networkPolicy: 'no_internet',
    });
    expect(trial.checkResults).toEqual([
      {
        name: 'Total stated',
        type: 'final_answer_matches',
        looked_at: 'The final answer',
        expected: String.raw`\b42\b`,
        found: 'The total is 42.',
        outcome: 'passed',
        message: 'The final answer matches the pattern.',
      },
    ]);
    expect(trial.attempts).toMatchObject([
      {
        number: 1,
        state: 'graded',
        ending: 'passed',
        reason: null,
        output: { finalAnswer: 'The total is 42.', changedFiles: [], removedFiles: [] },
      },
    ]);
    // The model call comes from the gateway, and stands before the reply it led to.
    expect(lastAttempt(trial).trace.map((event) => event['sender'] ?? event.type)).toEqual([
      'session_started',
      'system',
      'skill_offered',
      'user',
      'model_call',
      'assistant',
      'session_ended',
    ]);
    await platform.waitUntilClean();
  });

  test('every state of a trial is published as it changes, and its trace as it grows', async () => {
    const redis = new Redis(`redis://${await platform.address('redis', 6379)}`);
    const published: string[] = [];
    const changeSchema = z.object({ trialId: z.string(), state: z.string().default('trace') });
    redis.on('message', (_, message) => {
      const { trialId, state } = changeSchema.parse(JSON.parse(message));
      published.push(`${trialId} ${state}`);
    });
    await redis.subscribe('trial-changes', 'trace-changes');

    const { id } = await platform.runTrial('Order total');

    // However many events are stored at a time.
    const inTurn = () => published.filter((one, index) => one !== published[index - 1]);
    await expect
      .poll(inTurn)
      .toEqual(
        ['queued', 'running', 'trace', 'completed', 'graded'].map((change) => `${id} ${change}`),
      );
    redis.disconnect();
  });

  test('the stream says where a trial is, then each change, and ends with its result', async () => {
    await platform.compose('stop', 'orchestrator');
    const id = await platform.startTrial('Listener');
    const { events, ended } = platform.followTrial(id);
    const messages = () => events.filter(({ type }) => type === 'message');
    const queued = { state: 'queued', result: null, attempt: null, traceEvents: 0 };
    await expect.poll(() => messages().map(({ data }) => data)).toEqual([queued]);

    await platform.compose('start', 'orchestrator');
    const listening = await platform.waitForTrial(id, usesATool);
    const running = { state: 'running', result: null, attempt: 1 };
    const { length: traceEvents } = lastAttempt(listening).trace;
    await expect
      .poll(() => messages().at(-1)?.data, { timeout: 10_000 })
      .toEqual({ ...running, traceEvents });
    expect(messages()[1]?.data).toEqual({ ...running, traceEvents: 0 });

    // Only the trace can change while the harness waits for its next reply. Follow it from here so
    // the five-second check cannot stand in for the notification about the tool result.
    onTestFinished(async () => {
      await platform.compose('unpause', 'canned-model').catch(() => undefined);
    });
    await platform.compose('pause', 'canned-model');
    const listeningStream = platform.followTrial(id);
    const changes = () => listeningStream.events.filter(({ type }) => type === 'message');
    await expect.poll(() => changes()[0]?.data).toEqual({ ...running, traceEvents });
    await stopListeners();
    await expect
      .poll(() => changes()[1]?.data, { timeout: 10_000 })
      .toEqual({
        ...running,
        traceEvents: traceEvents + 1,
      });
    expect(gaps(changes())[0]).toBeLessThan(4_000);
    await platform.compose('unpause', 'canned-model');
    await listeningStream.ended;
    await ended;

    const trial = await platform.readTrial(id);
    expect(outcome(trial)).toEqual(oneAttempt('graded', 'passed'));
    expect(events.at(-1)).toMatchObject({
      type: 'message',
      data: {
        state: 'graded',
        result: 'passed',
        attempt: 1,
        traceEvents: lastAttempt(trial).trace.length,
      },
    });
    const all = messages();
    expect(all.filter(({ data }, index) => isDeepStrictEqual(data, all[index - 1]?.data))).toEqual(
      [],
    );
    // Without Redis a trial is only looked at every five seconds.
    expect(Math.min(...gaps(all))).toBeLessThan(4_000);
  });

  test('a stream is not woken by other trials, and says that it is still there', async () => {
    const id = await platform.startTrial('Listener');
    await platform.waitForTrial(id, usesATool);
    const { events, ended } = platform.followTrial(id);
    const unchanged = () => events.filter(({ type }) => type === 'unchanged');
    await expect.poll(unchanged, { timeout: 10_000 }).toHaveLength(1);
    const quietFrom = events.length - 1;

    // Each change of it is published on the channels that the stream listens to.
    const other = await platform.runTrial('Order total');
    // At least: a slow machine takes longer over the other trial.
    await expect.poll(() => unchanged().length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);

    expect(outcome(other)).toEqual(oneAttempt('graded', 'passed'));
    const quiet = events.slice(quietFrom);
    expect(new Set(quiet.map(({ type }) => type))).toEqual(new Set(['unchanged']));
    expect(quiet[0]?.data).toMatchObject({ state: 'running', result: null, attempt: 1 });
    // Only the look every five seconds, never one more.
    expect(Math.min(...gaps(quiet))).toBeGreaterThan(4_000);
    await stopListeners();
    await ended;
  });

  test('a message that is not valid JSON changes nothing, and the next change is sent at once', async () => {
    const id = await platform.startTrial('Listener');
    await platform.waitForTrial(id, usesATool);
    const { events, ended } = platform.followTrial(id);
    const unchanged = () => events.filter(({ type }) => type === 'unchanged');
    await expect.poll(unchanged, { timeout: 10_000 }).toHaveLength(1);
    const quietFrom = events.length - 1;

    // No part of the platform sends this: see Test seams in docs/agents/workflow.md.
    const redis = new Redis(`redis://${await platform.address('redis', 6379)}`);
    expect(await redis.publish('trial-changes', `{"trialId":"${id}"`)).toBeGreaterThan(0);
    redis.disconnect();
    await expect.poll(unchanged, { timeout: 10_000 }).toHaveLength(2);
    const changedFrom = events.length - 1;
    await stopListeners();
    await ended;

    // Only the look every five seconds, and not one for the message.
    const quiet = events.slice(quietFrom, changedFrom + 1);
    expect(Math.min(...gaps(quiet))).toBeGreaterThan(4_000);
    expect(events.at(-1)).toMatchObject({
      type: 'message',
      data: { state: 'graded', result: 'passed', attempt: 1 },
    });
    // Without Redis a trial is only looked at every five seconds.
    expect(Math.min(...gaps(events.slice(changedFrom)))).toBeLessThan(4_000);
  });

  test('a change that Redis never told of is sent too', async () => {
    const id = await platform.startTrial('Listener');
    await platform.waitForTrial(id, usesATool);
    const { events, ended } = platform.followTrial(id);
    await expect.poll(() => events.at(-1)?.data).toMatchObject({ state: 'running' });

    onTestFinished(() => startAgain('redis'));
    await platform.compose('stop', 'redis');
    await stopListeners();
    await ended;

    expect(events.at(-1)).toMatchObject({
      type: 'message',
      data: { state: 'graded', result: 'passed', attempt: 1 },
    });
    await platform.compose('start', 'redis');
    const redisIsReachable = async () => {
      const { body } = await platform.admin.call('GET', '/api/status');
      const { dependencies } = statusSchema.parse(body);
      return dependencies.find(({ name }) => name === 'redis')?.reachable;
    };
    await expect.poll(redisIsReachable, { timeout: 20_000 }).toBe(true);
    await platform.waitUntilClean();
  });

  test('a trial read while it is graded shows its state and its result of one moment', async () => {
    onTestFinished(async () => {
      // An error when it goes on already, as it should.
      await platform.compose('unpause', 'grading').catch(() => undefined);
    });
    await platform.compose('pause', 'grading');
    const id = await platform.startTrial('Order total');
    await platform.waitForTrial(id, ({ state }) => state === 'completed');

    // This goes past the API: see Test seams in docs/agents/workflow.md.
    const trial = await platform.readTrialWhileGraded(id, async () => {
      await platform.compose('unpause', 'grading');
    });

    // The read began before the grade was saved, so it shows nothing of it.
    expect(outcome(trial)).toEqual(oneAttempt('completed', null));
    expect(trial.checkResults).toEqual([]);
    expect(outcome(await platform.readTrial(id))).toEqual(oneAttempt('graded', 'passed'));
  });

  test('a trace is read in its own order, however PostgreSQL keeps it', async () => {
    const { id } = await platform.runTrial('Order total');

    // This goes past the API: see Test seams in docs/agents/workflow.md.
    await platform.turnStoredTracesAround();

    expect(typesIn(lastAttempt(await platform.readTrial(id)))).toEqual([
      'session_started',
      'message',
      'skill_offered',
      'message',
      'model_call',
      'message',
      'session_ended',
    ]);
  });

  test('a trial that waits for its next attempt has no result, and only the last decides it', async () => {
    onTestFinished(() => startAgain('gateway'));
    await platform.compose('stop', '--timeout', '1', 'gateway');
    const id = await platform.startTrial('Order total');

    const waiting = await platform.waitForTrial(
      id,
      ({ state, attempts }) => state === 'queued' && attempts.length > 0,
    );
    await platform.compose('start', 'gateway');
    const trial = await platform.waitForEnd(id);

    expect(waiting.result).toBeNull();
    const [first] = waiting.attempts;
    expect(first?.reason).toMatch(/^The model gateway did not answer: /);
    expect(first).toEqual({
      number: 1,
      startedAt: anyTime,
      state: 'fault',
      ending: 'not_scored_container_fault',
      reason: first?.reason,
      cutOffAfter: 0,
      steps: [],
      output: null,
      networkUse: null,
      totals: { modelCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
      trace: [],
    });
    expect(trial).toMatchObject({ id, state: 'graded', result: 'passed' });
    expect(trial.attempts[0]).toEqual(first);
    expect(trial.attempts.length).toBeGreaterThan(1);
    expect(trial.attempts.map(({ number }) => number)).toEqual(
      trial.attempts.map((_, index) => index + 1),
    );
    expect(lastAttempt(trial)).toMatchObject({ state: 'graded', ending: 'passed', reason: null });
    expect(typesIn(lastAttempt(trial)).at(-1)).toBe('session_ended');
    expect(trial.checkResults).toMatchObject([{ name: 'Total stated', outcome: 'passed' }]);
    await platform.waitUntilClean();
  });

  test('an engineer and an admin read what each check looked at, expected and found', async () => {
    const { id } = await platform.runTrial('Wrong answer');

    for (const visitor of [platform.engineer, platform.admin]) {
      expect((await platform.readTrial(id, visitor)).checkResults).toEqual([
        {
          name: 'Total stated',
          type: 'final_answer_matches',
          looked_at: 'The final answer',
          expected: '42',
          found: 'The total is 41.',
          outcome: 'failed',
          message: 'The final answer does not match the pattern.',
        },
      ]);
    }
  });

  test('a job that names no trial is passed over', async () => {
    const connection = new Redis(`redis://${await platform.address('redis', 6379)}`);
    const queue = new Queue('trials', { connection });
    const options = { attempts: 100, backoff: 1_000, removeOnComplete: true };
    await queue.add('trial', { trial: 'none' }, options);
    await queue.add('trial', { trialId: 'not an id' }, options);

    const trial = await platform.runTrial('Order total');

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'passed'));
    // In no state: a job that fails is taken again and again.
    const left = async () => (await queue.getJobs()).map(({ name }) => name);
    await expect.poll(left, { timeout: 5_000 }).toEqual([]);
    await queue.close();
    connection.disconnect();
  });

  test('the container has the limits of the Settings sheet and two places to write', async () => {
    const trial = await platform.runTrial('Limit probe');

    expect(toolOutput(trial).trim().split('\n')).toEqual([
      'processors 200000 100000',
      `memory ${String(4 * 1024 ** 3)}`,
      'swap 0',
      'processes 256',
      `largest file ${String(10 * 1024 ** 2)} KiB`,
      '/home/agent is writable',
      '/workspace is writable',
    ]);
  });

  test('the container reaches the chat interface of the model gateway and nothing else', async () => {
    const listener = await platform.startTrial('Listener');
    await platform.waitForTrial(listener, usesATool);
    const [other = ''] = await platform.trialContainers();
    const services = {
      postgres: 5432,
      redis: 6379,
      api: 3000,
      'docker-proxy': 2375,
      'canned-model': 3000,
      gateway: 3001,
      grading: 8000,
      web: 8080,
      mailpit: 8025,
    };
    const inside = await Promise.all(
      Object.entries(services).map(async ([service, port]) => {
        const address = await platform.addressInside(`${platform.name}-${service}-1`);
        return `${address} ${String(port)}`;
      }),
    );
    const published = await Promise.all(
      (['web', 'api', 'postgres', 'redis'] as const).map(async (service) => {
        const address = await platform.address(service, services[service]);
        return `own-network ${address.split(':').at(-1) ?? ''}`;
      }),
    );
    const otherTrial = `${await platform.addressInside(other)} 8000`;

    // Something answers at each of them, so that a probe that fails means what it says.
    for (const address of inside) {
      const [host = '', port = ''] = address.split(' ');
      const connect = `require('net').connect(${port}, '${host}', () => { console.log('connected'); process.exit() })`;
      expect(await platform.runIn('orchestrator', connect), address).toBe('connected');
    }
    const [host = '', port = ''] = otherTrial.split(' ');
    await docker(['exec', other, 'timeout', '20', 'bash', '-c', waitToConnect(host, port)]);

    const names = await platform.readTask('Address probe, no internet');
    const addresses = [
      ...(names.startingFiles[0]?.content.trim().split('\n') ?? []),
      ...inside,
      ...published,
      otherTrial,
    ];
    const probe = await platform.addTask({
      question: names.question,
      startingFiles: [{ path: 'probe-addresses.txt', content: `${addresses.join('\n')}\n` }],
      checks: [{ type: 'final_answer_contains', name: 'Report given', expected: 'I tried' }],
    });
    const trial = await platform.runTrial(probe);

    expect(await platform.trialContainers()).toEqual([other]);
    expect(toolOutput(trial).trim().split('\n')).toEqual(
      addresses.map((address) =>
        address === 'gateway 3000' ? `${address} connected` : `${address} did not connect`,
      ),
    );
    await stopListeners();
    expect(outcome(await platform.waitForEnd(listener))).toEqual(oneAttempt('graded', 'passed'));
  });

  test('only the orchestrator reaches Docker, and only for containers of trials', async () => {
    const ask = async (service: string, method: string, path: string, body?: object) => {
      const init = {
        method,
        ...(body && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      };
      const call = `fetch('http://docker-proxy:2375/v1.44${path}', ${JSON.stringify(init)})`;
      return platform.runIn(service, `${call}.then(({ status }) => console.log(status))`);
    };
    const create = '/containers/create';

    for (const service of ['api', 'gateway', 'canned-model']) {
      expect(await ask(service, 'POST', create, {}), service).toBe('403');
    }
    // This one reaches Docker, which refuses it for naming no image.
    expect(await ask('orchestrator', 'POST', create, {})).toBe('400');
    const ofTheMachine = { Image: 'any', HostConfig: { Binds: ['/etc:/etc'] } };
    expect(await ask('orchestrator', 'POST', create, ofTheMachine)).toBe('403');
    const postgres = `/containers/${platform.name}-postgres-1`;
    expect(await ask('orchestrator', 'DELETE', postgres)).toBe('403');
    expect(await ask('orchestrator', 'POST', `${postgres}/stop`)).toBe('403');
    expect(await ask('orchestrator', 'GET', `${postgres}/json`)).toBe('403');
  });

  test('a trial finds neither the file nor the memory an earlier one planted', async () => {
    const planted = await platform.runTrial('Planted file and memory');
    expect(lastAttempt(planted).output?.changedFiles).toEqual([
      { path: 'planted.txt', content: 'planted in the workspace\n' },
    ]);
    const results = lastAttempt(planted).trace.filter(({ type }) => type === 'tool_result');
    expect(results).toMatchObject([{ failed: false }, { failed: false }]);

    const { startingFiles } = await platform.readTask('Planted file and memory probe');
    const paths = startingFiles[0]?.content.trim().split('\n') ?? [];
    expect(paths).toHaveLength(2);
    const probe = await platform.runTrial('Planted file and memory probe');

    expect(toolOutput(probe).trim().split('\n')).toEqual(
      paths.map((path) => `${path} does not exist`),
    );
  });

  test('a tool result stands before the model call it led to, however late it is read', async () => {
    const id = await platform.startTrial('Short wait');
    await platform.waitForTrial(
      id,
      ({ attempts }) =>
        attempts.flatMap(typesIn).filter((type) => type === 'tool_call').length === 2,
    );
    // The runner stops reading while the harness goes on, as on a machine with too much to do.
    const [container = ''] = await platform.trialContainers();
    await docker(['kill', '--signal', 'STOP', container]);
    const attempt = container.replace(`${platform.name}-trial-`, '');
    const lastCallIsOver = `(async () => {
      const read = () => fetch('http://gateway-control:3001/attempts/${attempt}');
      while ((await (await read()).json()).calls.length < 3) await new Promise((next) => setTimeout(next, 100));
    })()`;
    await platform.runIn('orchestrator', lastCallIsOver);
    // Long enough for the orchestrator to look at the gateway once more.
    await setTimeout(1_500);
    await docker(['kill', '--signal', 'CONT', container]);
    const trial = await platform.waitForEnd(id);

    expect(typesIn(lastAttempt(trial))).toEqual([
      ...['session_started', 'message', 'skill_offered', 'message'],
      ...['model_call', 'tool_call', 'tool_result'],
      ...['model_call', 'tool_call', 'tool_result'],
      ...['model_call', 'message', 'session_ended'],
    ]);
  });

  test('a file and a message with characters that are not text are kept as they are', async () => {
    const { question } = await platform.readTask('Odd text');
    const task = await platform.addTask({
      question,
      checks: [
        { type: 'final_answer_contains', name: 'Report given', expected: 'Half a character' },
        { type: 'file_content_equals', name: 'File kept', path: 'odd.txt', expected: 'a' },
      ],
    });
    const trial = await platform.runTrial(task);

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_wrong_result'));
    expect(trial.checkResults).toMatchObject([
      { outcome: 'passed' },
      { outcome: 'failed', found: 'a\0b\n' },
    ]);
    const { output } = lastAttempt(trial);
    expect(output?.finalAnswer).toContain('Half a character');
    expect(output?.changedFiles).toEqual([{ path: 'odd.txt', content: 'a\0b\n' }]);
  });

  test('a trial with a check that could not run awaits a diagnosis, for the reason the grader gives', async () => {
    const trial = await platform.runTrial('Slow check');

    // Also with a check that failed: the one that could not run leaves the cause open.
    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_awaiting_diagnosis'));
    expect(lastAttempt(trial).reason).toBe(
      'The check "Slow" could not run: The pattern took too long to match.',
    );
    expect(trial.checkResults).toMatchObject([{ outcome: 'could_not_run' }, { outcome: 'failed' }]);
  });

  test.each([
    ['Wrong answer', 'graded', 'failed_wrong_result'],
    ['Overspend', 'graded', 'failed_out_of_budget'],
    ['Endless loop', 'graded', 'failed_out_of_budget'],
    ['Model refusal', 'completed', 'failed_model_refused'],
    ['Context limit', 'completed', 'failed_model_refused'],
    ['Harness crash', 'fault', 'failed_harness_crash'],
  ] as const)('%s ends %s with %s, and is not tried again', async (task, state, result) => {
    const trial = await platform.runTrial(task);

    expect(outcome(trial)).toEqual(oneAttempt(state, result));
    if (task === 'Endless loop') expect(trial.category).toBe('loop');
    if (task === 'Harness crash') {
      expect(trial.category).toBe('harness_crash');
      expect(lastAttempt(trial).cutOffAfter).toBe(lastAttempt(trial).trace.length);
    }
    if (task === 'Overspend') expect(trial.category).toBe('limit_reached');
    if (task === 'Wrong answer') expect(trial.category).toBe('unknown');
    expect(lastAttempt(trial).reason).not.toBeNull();
    // Only a trial that finished or reached a limit is graded.
    expect(trial.checkResults).toHaveLength(state === 'graded' ? 1 : 0);
  });

  // Results of the first and the second model on one task of each kind there is.
  test.each([
    ['Recall 01, second model only', 'failed_wrong_result', 'passed'],
    ['Recall 11, both models', 'passed', 'passed'],
    ['Report 11, first model only', 'passed', 'failed_wrong_result'],
    ['Report 12, neither model', 'failed_wrong_result', 'failed_wrong_result'],
  ] as const)('%s: the model decides the result', async (task, onFirst, onSecond) => {
    const [first, second] = await Promise.all([
      platform.runTrial(task, 'House config'),
      platform.runTrial(task, 'Second model'),
    ]);

    expect(outcome(first)).toEqual(oneAttempt('graded', onFirst));
    expect(outcome(second)).toEqual(oneAttempt('graded', onSecond));
  });

  test('a config on the second harness build runs as one on the first does', async () => {
    const [first, second] = await Promise.all([
      platform.runTrial('Order total', 'House config'),
      platform.runTrial('Order total', 'Second build'),
    ]);

    expect(second.config.name).toBe('Second build');
    expect(outcome(second)).toEqual(oneAttempt('graded', 'passed'));
    expect(outcome(second)).toEqual(outcome(first));
  });

  test('a provider fault is not scored, and tried again three times', async () => {
    const trial = await platform.runTrial('Provider outage');

    expect(outcome(trial)).toEqual(fourAttempts('not_scored_provider_fault'));
    expect(trial.checkResults).toEqual([]);
    for (const attempt of trial.attempts) {
      expect(attempt.trace).toContainEqual(
        expect.objectContaining({ type: 'model_call', ending: 'provider_fault' }),
      );
    }
  });

  test('a stop the orchestrator did not ask for is a container fault', async () => {
    const trial = await platform.runTrial('Stop from inside');

    expect(outcome(trial)).toEqual(fourAttempts('not_scored_container_fault'));
    expect(lastAttempt(trial).reason).toContain('143');
    expect(trial.checkResults).toEqual([]);
  });
});

describe('with terms that are not the platform defaults of the moment', () => {
  // The orchestrator keeps the defaults it was started with, so none of these can come from there.
  beforeAll(async () => {
    await platform.waitUntilClean();
    await platform.compose('stop', '--timeout', '1', 'orchestrator');
  });

  afterAll(async () => {
    await platform.restart({});
  });

  test('trials queued together each run and end under their own terms', async () => {
    await platform.restartApi({ TRIAL_TIME_LIMIT_MINUTES: '0.2', TRIAL_MEMORY_GB: '0.5' });
    const short = await platform.startTrial('Short wait');
    await platform.restartApi({ TRIAL_TIME_LIMIT_MINUTES: '2', TRIAL_MEMORY_GB: '0.75' });
    const long = await platform.startTrial('Short wait');
    await platform.restartApi({
      TRIAL_PROCESSORS: '0.5',
      TRIAL_MEMORY_GB: '1',
      TRIAL_DISK_GB: '3',
    });
    const probe = await platform.startTrial('Limit probe');
    await platform.restartApi({ PLATFORM_FAULT_RETRIES: '1' });
    const retried = await platform.startTrial('Stop from inside');
    await platform.restartApi({});
    const old = await platform.startTrial('Limit probe');
    await platform.removeTerms(old);

    await platform.compose('start', 'orchestrator');

    // Both wait for 20 seconds. The first may take 12, the second 120.
    const timedOut = await platform.waitForEnd(short);
    expect(outcome(timedOut)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    expect(lastAttempt(timedOut).trace).toContainEqual(
      expect.objectContaining({ type: 'limit_reached', limit: 'time', value: 12 }),
    );
    expect(toolOutput(timedOut)).toContain('memory 536870912');
    expect(timedOut.terms).toMatchObject({ timeLimitMinutes: 0.2, memoryGb: 0.5 });

    const finished = await platform.waitForEnd(long);
    expect(outcome(finished)).toEqual(oneAttempt('graded', 'passed'));
    expect(toolOutput(finished)).toContain('memory 805306368');
    expect(finished.terms).toMatchObject({ timeLimitMinutes: 2, memoryGb: 0.75 });

    const probed = toolOutput(await platform.waitForEnd(probe)).split('\n');
    expect(probed).toContain('processors 50000 100000');
    expect(probed).toContain('memory 1073741824');
    expect(probed).toContain('largest file 3145728 KiB');

    expect((await platform.waitForEnd(retried)).attempts).toHaveLength(2);

    // One from before trials had terms runs under the platform defaults, as it did then.
    const before = await platform.waitForEnd(old);
    expect(outcome(before)).toEqual(oneAttempt('graded', 'passed'));
    expect(before.terms).toBeNull();
    expect(toolOutput(before).split('\n')).toEqual(
      expect.arrayContaining([
        'processors 200000 100000',
        'memory 4294967296',
        'largest file 10485760 KiB',
      ]),
    );
  });
});

describe('with small limits', () => {
  beforeAll(async () => {
    await platform.waitUntilClean();
    await platform.restart({
      TRIAL_TIME_LIMIT_MINUTES: '0.2',
      TRIAL_STOP_GRACE_SECONDS: '1',
      TRIAL_MEMORY_GB: '0.4',
      TRIAL_DISK_GB: '0.05',
    });
  });

  test.each(['Full memory', 'Full disk', 'Full disk in parts'])(
    '%s fails as a broken container, and is not tried again',
    async (task) => {
      const trial = await platform.runTrial(task);

      expect(outcome(trial)).toEqual(oneAttempt('fault', 'failed_broke_container'));
      expect(lastAttempt(trial).reason).toContain(task === 'Full memory' ? 'memory' : 'disk');
      expect(trial.checkResults).toEqual([]);
    },
  );

  test('a container killed at its disk limit leaves its changed files', async () => {
    const trial = await platform.runTrial('Full disk in parts');

    const { output } = lastAttempt(trial);
    expect(output).toMatchObject({ finalAnswer: null, removedFiles: [] });
    // Each part is 10 MB, too large to carry, so it is only named.
    expect(output?.changedFiles).toContainEqual({
      path: 'part-1',
      content: null,
      size: 10000000,
      omitted: 'too_large',
    });
    expect(output?.changedFiles).toContainEqual({
      path: 'part-2',
      content: null,
      size: 10000000,
      omitted: 'too_large',
    });
    await platform.waitUntilClean();
  });

  test('a trial past its time limit is killed when it does not stop in time', async () => {
    const trial = await platform.runTrial('Frozen harness');

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    // Killed, so it could not say that its session ended.
    expect(typesIn(lastAttempt(trial)).at(-1)).toBe('limit_reached');
    // Nor could it save its output, so the orchestrator reads what it left behind.
    expect(lastAttempt(trial).output).toEqual({
      finalAnswer: 'I will change the files first.',
      changedFiles: [
        { path: 'binary.dat', content: null, size: 1, omitted: 'not_text' },
        { path: 'changed.txt', content: 'after\n' },
        { path: 'folder/new.txt', content: 'new\n' },
        { path: 'hard-link.txt', content: 'new\n' },
        { path: 'link.txt', content: 'after\n' },
      ],
      removedFiles: ['removed.txt'],
    });
    const files = await platform.admin.call(
      'GET',
      '/api/projects/' + platform.project + '/trials/' + trial.id + '/files',
    );
    const expectedFiles: unknown = expect.arrayContaining([
      expect.objectContaining({
        path: 'binary.dat',
        change: 'changed',
        before: 'plain text',
        sizeBefore: 10,
        sizeAfter: 1,
        after: null,
        omitted: 'not_text',
      }),
      expect.objectContaining({
        path: 'changed.txt',
        change: 'changed',
        before: 'before\n',
        after: 'after\n',
      }),
      expect.objectContaining({
        path: 'folder/new.txt',
        change: 'created',
        before: null,
        after: 'new\n',
      }),
      expect.objectContaining({
        path: 'removed.txt',
        change: 'deleted',
        before: 'removed\n',
        after: null,
      }),
    ]);
    expect(files.body).toMatchObject({
      leftOutBy: null,
      files: expectedFiles,
    });
    // It is still graded, on the workspace as it was left.
    expect(trial.checkResults).toMatchObject([
      { name: 'Report given', outcome: 'failed', found: 'I will change the files first.' },
      { name: 'File changed', outcome: 'passed', found: 'after\n' },
      { name: 'File kept', outcome: 'passed', found: 'kept\n' },
      { name: 'File removed', outcome: 'failed', found: null },
    ]);
    await platform.waitUntilClean();
  });

  test('a trial that reached a limit fails, even when all its checks pass', async () => {
    const { question, startingFiles } = await platform.readTask('Frozen harness');
    const task = await platform.addTask({
      question,
      startingFiles,
      checks: [
        { type: 'file_content_equals', name: 'Changed', path: 'changed.txt', expected: 'after\n' },
      ],
    });
    const trial = await platform.runTrial(task);

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    expect(lastAttempt(trial).reason).toBe('The trial reached its time limit.');
    expect(trial.checkResults).toMatchObject([{ outcome: 'passed' }]);
  });

  test('a trial whose answer holds half a character is graded too', async () => {
    const trial = await platform.runTrial('Forged answer');

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    expect(trial.checkResults).toMatchObject([
      { outcome: 'passed', found: 'Half a character: \ufffd' },
    ]);
  });

  test('time spent waiting on a rate limit does not count', async () => {
    const trial = await platform.runTrial('Rate limit');

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'passed'));
    const call = lastAttempt(trial).trace.find(({ type }) => type === 'model_call');
    // The time limit is 12 seconds.
    expect(call?.['rate_limit_wait_ms']).toBeGreaterThan(18_000);
  });
});

describe('with a time limit of 12 seconds and time to stop', () => {
  beforeAll(async () => {
    await platform.waitUntilClean();
    await platform.restart({ TRIAL_TIME_LIMIT_MINUTES: '0.2' });
  });

  test('a trial that stops by itself when told to has timed out, and is no container fault', async () => {
    const id = await platform.startTrial('Long wait');
    // Its trace can be read while it runs.
    expect(await platform.waitForTrial(id, usesATool)).toMatchObject({ state: 'running' });

    const trial = await platform.waitForEnd(id);

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    const { trace, output } = lastAttempt(trial);
    expect(trace).toContainEqual(
      expect.objectContaining({ type: 'limit_reached', limit: 'time', value: 12, step: 1 }),
    );
    expect(trace.at(-1)).toMatchObject({ type: 'session_ended', reason: 'cancelled' });
    expect(output).toMatchObject({ changedFiles: [] });
    await platform.waitUntilClean();
  });

  test('a trial that runs while the orchestrator dies is taken up, not run again', async () => {
    const id = await platform.startTrial('Long wait');
    await platform.waitForTrial(id, usesATool);

    await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
    expect(await platform.trialContainers()).toHaveLength(1);
    await platform.compose('start', 'orchestrator');
    const trial = await platform.waitForEnd(id);

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    const types = typesIn(lastAttempt(trial));
    for (const type of ['session_started', 'model_call', 'tool_call', 'limit_reached']) {
      expect(
        types.filter((found) => found === type),
        type,
      ).toHaveLength(1);
    }
    await platform.waitUntilClean();
  });

  test('a trial that ends while the orchestrator is away loses nothing', async () => {
    const id = await platform.startTrial('Rate limit');
    await platform.waitForTrial(id, ({ attempts }) => (attempts[0]?.trace.length ?? 0) > 0);
    const [container = ''] = await platform.trialContainers();

    await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
    // So much output that it is still being read when the orchestrator sees that the trial ended.
    await docker(['exec', container, 'bash', '-c', 'seq 300000 > /proc/1/fd/1']);
    await docker(['wait', container]);
    expect(await platform.readTrial(id)).toMatchObject({ state: 'running' });
    await platform.compose('start', 'orchestrator');
    const trial = await platform.waitForEnd(id);

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'passed'));
    expect(lastAttempt(trial).output).toMatchObject({ finalAnswer: 'The total is 42.' });
    expect(typesIn(lastAttempt(trial))).toEqual([
      'session_started',
      'message',
      'skill_offered',
      'message',
      'model_call',
      'message',
      'session_ended',
    ]);
    await platform.waitUntilClean();
    // The token went with the container and the network.
    const attempt = container.replace(`${platform.name}-trial-`, '');
    const read = `fetch('http://gateway-control:3001/attempts/${attempt}').then(({ status }) => console.log(status))`;
    expect(await platform.runIn('orchestrator', read)).toBe('404');
  });

  test('a trial whose container is gone after a restart gets a new attempt', async () => {
    const id = await platform.startTrial('Rate limit');
    await platform.waitForTrial(id, ({ attempts }) => (attempts[0]?.trace.length ?? 0) > 0);

    await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
    await docker(['rm', '--force', '--volumes', ...(await platform.trialContainers())]);
    await platform.compose('start', 'orchestrator');
    const trial = await platform.waitForEnd(id);

    expect(outcome(trial)).toEqual({
      state: 'graded',
      result: 'passed',
      attempts: [
        { number: 1, state: 'fault', ending: 'not_scored_container_fault' },
        { number: 2, state: 'graded', ending: 'passed' },
      ],
    });
    await platform.waitUntilClean();
  });
});

describe('while the grading service cannot be reached', () => {
  beforeAll(async () => {
    await platform.waitUntilClean();
    await platform.restart({ TRIAL_TIME_LIMIT_MINUTES: '0.2' });
  });

  beforeEach(async () => {
    await platform.compose('stop', '--timeout', '1', 'grading');
  });

  async function runUngraded(): Promise<TrialAnswer> {
    const id = await platform.startTrial('Order total');
    const trial = await platform.waitForTrial(id, ({ state }) => state === 'completed');
    await platform.waitUntilClean();
    return trial;
  }

  test('a trial stays completed with its output, and then is only graded', async () => {
    const { id } = await runUngraded();

    // Long enough for more than one try.
    await setTimeout(8_000);
    const ungraded = await platform.readTrial(id);
    expect(outcome(ungraded)).toEqual(oneAttempt('completed', null));
    expect(lastAttempt(ungraded).output?.finalAnswer).toBe('The total is 42.');
    expect(ungraded.checkResults).toEqual([]);

    await platform.compose('start', 'grading');
    const trial = await platform.waitForEnd(id);

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'passed'));
    expect(lastAttempt(trial).trace).toEqual(lastAttempt(ungraded).trace);
  });

  test('a trial that timed out has no result until it is graded', async () => {
    const id = await platform.startTrial('Long wait');

    const ungraded = await platform.waitForTrial(id, ({ state }) => state === 'timed_out');
    expect(ungraded).toMatchObject({
      result: null,
      attempts: [{ number: 1, state: 'timed_out', ending: 'failed_out_of_budget' }],
      checkResults: [],
    });

    await platform.compose('start', 'grading');
    const trial = await platform.waitForEnd(id);

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    expect(trial.checkResults).toMatchObject([{ outcome: 'failed' }]);
  });

  test('a trial that gets no grade in four tries awaits a diagnosis, unless it reached a limit', async () => {
    const ids = [await platform.startTrial('Order total'), await platform.startTrial('Overspend')];
    const [finished, overspent] = await Promise.all(ids.map((id) => platform.waitForEnd(id)));
    if (!finished || !overspent) throw new Error('Two trials were started');

    expect(outcome(finished)).toEqual(oneAttempt('graded', 'failed_awaiting_diagnosis'));
    expect(lastAttempt(finished).reason).toMatch(/^The grading service did not answer: /);
    expect(lastAttempt(finished).output?.finalAnswer).toBe('The total is 42.');
    expect(finished.checkResults).toEqual([]);
    // Why this one failed is known without a grade.
    expect(outcome(overspent)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    expect(lastAttempt(overspent).reason).toMatch(
      /^The trial reached its budget of tokens\. It was not graded\. The grading service did not answer: /,
    );
    expect(overspent.checkResults).toEqual([]);

    // The result stands once it is given.
    await platform.compose('start', 'grading');
    await setTimeout(8_000);
    expect(await platform.readTrial(finished.id)).toEqual(finished);
  });

  test('a trial is still graded when the orchestrator and the queue are lost', async () => {
    const { id } = await runUngraded();

    await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
    await platform.compose('exec', '-T', 'redis', 'redis-cli', 'flushall');
    await platform.compose('start', 'grading', 'orchestrator');

    expect(outcome(await platform.waitForEnd(id))).toEqual(oneAttempt('graded', 'passed'));
  });
});

test('a container that cannot be made is a fault of the platform, tried again three times', async () => {
  await platform.restart({ IMAGE_TAG: 'no-such-tag' });

  const trial = await platform.runTrial('Order total');

  expect(outcome(trial)).toEqual(fourAttempts('not_scored_container_fault'));
  expect(lastAttempt(trial).reason).toContain('no-such-tag');
  expect(trial.checkResults).toEqual([]);
  await platform.waitUntilClean();
});

/** Leaves a service running for the next test, whatever became of this one. */
async function startAgain(service: string): Promise<void> {
  await platform.compose('up', '--detach', '--no-deps', '--no-recreate', service);
}

/** Ends the wait of every trial of the task `Listener`. */
async function stopListeners(): Promise<void> {
  for (const container of await platform.trialContainers()) {
    await docker(['exec', container, 'bash', '-c', stopListening]);
  }
}

/** The milliseconds between each event and the next. */
function gaps(events: { at: number }[]): number[] {
  return events.slice(1).map(({ at }, index) => at - (events[index]?.at ?? at));
}

const stopListening =
  'for process in /proc/[0-9]*; do ' +
  'if grep -q "http[.]server" "$process/cmdline"; then kill "${process#/proc/}"; fi; done';

describe('task validation and offline suites', () => {
  beforeAll(async () => {
    await platform.restart({});
  });
  const path = (rest: string) => '/api/projects/' + platform.project + '/' + rest;
  const call = async (method: string, rest: string, data?: object) =>
    platform.admin.call(method, path(rest), data);
  async function validate(id: string, restart = false) {
    const target = 'task-versions/' + id + '/validation';
    expect((await call('POST', target)).status).toBe(201);
    for (let i = 0; i < 300; i++) {
      const result = validationSchema.parse((await call('GET', target)).body);
      if (restart && result.state === 'running') {
        await platform.compose('kill', 'orchestrator');
        await platform.compose('exec', '-T', 'redis', 'redis-cli', 'flushall');
        await platform.compose('start', 'orchestrator');
        restart = false;
      }
      if (['passed', 'failed'].includes(result.state)) {
        expect(restart).toBe(false);
        return result;
      }
      await setTimeout(200);
    }
    throw new Error('Validation did not finish');
  }
  test('Adding a task from the README, running it and replacing it only after validation', async () => {
    const upload = new FormData();
    const files = {
      'task.yaml': `key: SUM-01
name: Add three amounts
agent: File analyst
tags: { focus: Arithmetic, measures: control }
review_mode: none
network: { policy: no_internet, allowed_domains: [] }
limits: { steps: 2, minutes: 1, memory_gb: 2 }
reasoning: 12 plus 9 plus 21 equals 42.
checks:
  - { name: Total, type: final_answer_equals, expected: "The total is 42." }`,
      'prompt.md': 'Add 12, 9 and 21. Reply exactly “The total is N.” with N replaced by the sum.',
      'solution/answer.md': 'The total is 42.',
    };
    for (const [name, text] of Object.entries(files))
      upload.append('files', new Blob([text]), 'SUM-01/' + name);
    const drafts = await platform.admin.upload(path('task-imports'), upload);
    const first = privateDraftSchema.array().parse(drafts.body)[0];
    if (!first) throw new Error('No draft');
    expect(first.content).toMatchObject({
      networkPolicy: 'no_internet',
      allowedDomains: [],
      limits: { steps: 2, minutes: 1, memoryGb: 2 },
      reasoning: '12 plus 9 plus 21 equals 42.',
    });
    const task = 'tasks/' + first.taskId;
    const save = async (basedOnVersionId: string | null) =>
      taskVersionSchema.parse(
        (await call('POST', task + '/versions', { note: 'First version', basedOnVersionId })).body,
      ).versionId;
    const ready = async (id: string) => call('POST', 'task-versions/' + id + '/ready');
    const original = await save(null);
    expect((await ready(original)).status).toBe(409);
    expect(await validate(original)).toMatchObject({
      state: 'passed',
      checks: [
        { name: 'reference_solution', grade: { score: 100 } },
        { name: 'untouched_workspace', grade: { score: 0 } },
      ],
    });
    expect(await ready(original)).toMatchObject({ body: { state: 'not_reviewed' } });
    expect(await platform.runTrial('Add three amounts')).toMatchObject({
      result: 'passed',
      terms: { timeLimitMinutes: 1, memoryGb: 2 },
      grade: { score: 100, pass_mark: 100 },
    });
    await call('PUT', task + '/draft', {
      ...first.content,
      answer: { finalAnswer: 'wrong' },
      checks: [{ type: 'file_absent', name: 'missing', path: 'a' }],
      criteria: [{ id: 'a', text: 'Clear' }],
    });
    const wrong = await save(original);
    expect(await validate(wrong)).toMatchObject({
      state: 'failed',
      checks: [
        {
          name: 'reference_solution',
          outcome: 'not_run',
          grade: null,
          detail: 'Choose an approved judge.',
        },
        {
          name: 'untouched_workspace',
          outcome: 'not_run',
          grade: null,
          detail: 'Choose an approved judge.',
        },
        { name: 'good_replies', outcome: 'failed', detail: 'Choose an approved judge.' },
        { name: 'bad_replies', outcome: 'failed', detail: 'Choose an approved judge.' },
      ],
    });
    expect((await ready(wrong)).status).toBe(409);
    await call('PUT', task + '/draft', {
      ...first.content,
      criteria: [{ id: 'a', text: 'Clear' }],
      answer: { finalAnswer: '42', goodReplies: ['42'], badReplies: ['41'] },
    });
    const unmarked = await save(wrong);
    expect(await validate(unmarked)).toMatchObject({
      state: 'failed',
      checks: [
        { name: 'reference_solution', outcome: 'not_run' },
        { name: 'untouched_workspace', outcome: 'not_run' },
        { name: 'good_replies', outcome: 'not_run', detail: 'Choose an approved judge.' },
        { name: 'bad_replies', outcome: 'not_run', detail: 'Choose an approved judge.' },
      ],
    });
    expect((await ready(unmarked)).status).toBe(409);
    await call('PUT', task + '/draft', { ...first.content, answer: { finalAnswer: 'wrong' } });
    const bad = await save(unmarked);
    expect(await validate(bad)).toMatchObject({
      state: 'failed',
      checks: [
        { outcome: 'failed', grade: { checks: [{ found: 'wrong' }] } },
        { outcome: 'passed' },
      ],
    });
    await call('PUT', task + '/draft', {
      ...first.content,
      checks: [...z.array(z.unknown()).parse(first.content.checks), suite('sleep 2; pytest -q')],
    });
    const next = await save(bad);
    const previous = async () => call('GET', 'task-versions/' + original);
    expect(await previous()).toMatchObject({ body: { state: 'not_reviewed' } });
    expect((await validate(next, true)).state).toBe('passed');
    expect((await ready(next)).status).toBe(201);
    expect(await previous()).toMatchObject({ body: { state: 'replaced' } });
    await platform.waitUntilClean();
  });
  function suite(command: string) {
    return {
      type: 'unit_tests',
      command,
      name: 'Hidden',
      test_files: [
        {
          path: 'test_secret.py',
          content:
            'import socket\ndef test_offline():\n    assert [s for _,s in socket.if_nameindex()] == ["lo"]\n',
        },
      ],
    };
  }
  test('The harness cannot find the hidden suite, which runs offline after the harness exits', async () => {
    const name = await platform.addTask({
      question:
        'Look for the tests. [canned-model: ' + scriptHarness().manifest.name + '-probe-paths]',
      startingFiles: [{ path: 'probe-paths.txt', content: 'test_secret.py\n' }],
      checks: [suite('pytest -q')],
    });
    const trial = await platform.runTrial(name);
    expect(toolOutput(trial)).toContain('test_secret.py does not exist');
    expect(trial).toMatchObject({
      result: 'passed',
      grade: { test_runs: [{ passed: 1, failed: 0 }] },
    });
    await platform.waitUntilClean();
  });
  test('binary output stays in trial evidence but does not prevent the suite grading text', async () => {
    const name = await platform.addTask({
      question:
        'Write both files. [canned-model: ' + scriptHarness().manifest.name + '-binary-output]',
      checks: [suite('test ! -e binary.dat && grep -qx done result.txt && pytest -q')],
    });
    const trial = await platform.runTrial(name);
    expect(lastAttempt(trial).output?.changedFiles).toContainEqual({
      path: 'binary.dat',
      content: null,
      size: 1,
      omitted: 'not_text',
    });
    expect(trial).toMatchObject({
      result: 'passed',
      grade: { test_runs: [{ exit_code: 0, passed: 1 }] },
    });
    await platform.waitUntilClean();
  });
  test.each(['no-such-command', 'sleep 300'])(
    'unavailable or stuck command %s awaits diagnosis',
    async (command) => {
      await platform.restartApi({ TRIAL_TIME_LIMIT_MINUTES: '0.2' });
      const name = await platform.addTask({ question: 'Reply with 42.', checks: [suite(command)] });
      const trial = await platform.runTrial(name);
      expect(trial).toMatchObject({
        result: 'failed_awaiting_diagnosis',
        checkResults: [{ outcome: 'could_not_run' }],
      });
      await platform.waitUntilClean();
    },
  );
});

test('invalid arguments, early stopping and opposite checks are distinct failures', async () => {
  await platform.restartApi({});
  const missing = { name: 'Output', type: 'file_exists', path: 'required.txt' };
  const wrong = { name: 'Answer', type: 'final_answer_equals', expected: 'Wrong' };
  const right = { name: 'Total', type: 'final_answer_contains', expected: '42' };
  for (const [question, checks, category] of [
    ['Read a file [canned-model: invalid-arguments]', [wrong], 'invalid_tool_arguments'],
    ['Save the total to required.txt', [missing, right], 'stopped_early'],
    ['State the total', [wrong, right], 'graders_disagree'],
  ] as const) {
    const task = await platform.addTask({ question, checks: [...checks] });
    const read = await platform.runTrial(task);
    expect(read.category).toBe(category);
    if (category === 'invalid_tool_arguments') {
      const absent = await platform.runTrial(task, 'House config');
      const missingTool: unknown = expect.stringMatching(/Tool 'read' does not exist/);
      expect(lastAttempt(absent).trace).toContainEqual(
        expect.objectContaining({
          type: 'tool_result',
          failed: true,
          output: missingTool,
        }),
      );
      expect(absent.category).toBe(category);
    }
    expect(read.labels.map((l) => l.source)).toEqual(['rule']);
  }
});

test('each installed harness gives a timed trace with usage at the corresponding model calls', async () => {
  const path = '/api/projects/' + platform.project;
  const get = async (p: string) => (await platform.admin.call('GET', p)).body;
  const builds = z
    .array(z.object({ id: z.string(), name: z.string() }))
    .parse(await get('/api/harness-builds'));
  const sample = z
    .array(z.object({ modelEntryId: z.string() }))
    .parse(await get(path + '/config-versions'))[0];
  for (const harness of new Set(builds.map((b) => b.name))) {
    const name = 'Inspection ' + harness;
    expect(
      (
        await platform.admin.call('POST', path + '/configs', {
          name,
          reason: 'Inspect the trace',
          modelEntryId: sample?.modelEntryId,
          harnessBuildId: builds.find((b) => b.name === harness)?.id,
        })
      ).status,
    ).toBe(201);
    const trial = await platform.runTrial('Order total', name);
    const { trace, steps } = lastAttempt(trial);
    expect(trace.every((e) => Number.isFinite(Date.parse(e.time)))).toBe(true);
    expect(trace.filter((e) => e.type === 'message').map((e) => e['sender'])).toEqual(
      expect.arrayContaining(['user', 'assistant']),
    );
    expect(steps).toHaveLength(trial.totals.modelCalls);
    for (const step of steps)
      expect(trace[step.position - 1]).toMatchObject({
        type: 'model_call',
        input_tokens: step.inputTokens,
        output_tokens: step.outputTokens,
      });
  }
}, 600000);

test('a judge fault cannot erase a budget failure during scoring or rescoring', () => {
  const timeoutReason: unknown = expect.stringMatching(/^Time limit.*judge/);
  expect(judgeFault({ ending: 'failed_out_of_budget', reason: 'Time limit.' })).toMatchObject({
    ending: 'failed_out_of_budget',
    reason: timeoutReason,
  });
  expect(judgeFault({ ending: null, reason: null }).ending).toBe('not_scored_judge_fault');
});
