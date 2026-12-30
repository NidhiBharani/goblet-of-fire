import { runConfigName, scriptHarness } from './platform.js';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { describe, expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
import { statusSchema } from '../src/status/status.schema.js';
import { platform } from './orchestrator-fixture.js';
import {
  fourAttempts,
  lastAttempt,
  oneAttempt,
  outcome,
  toolOutput,
  typesIn,
  usesATool,
} from './trial-answers.js';
import { docker, waitToConnect } from './whole-platform.js';
import { createTask, saveVersion, accept } from './task-authoring.js';

const anyTime: unknown = expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/);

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
      'task_step_started',
      'system',
      'skill_offered',
      'user',
      'model_call',
      'assistant',
      'task_step_ended',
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
      'task_step_started',
      'message',
      'skill_offered',
      'message',
      'model_call',
      'message',
      'task_step_ended',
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
    // Nor does it stop the trials of experiments, which the dispatcher starts every second.
    await setTimeout(2_000);
    const log = await platform.compose('logs', '--no-log-prefix', 'orchestrator');
    expect(log).not.toContain('Cannot start waiting trials');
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
      ...['session_started', 'task_step_started', 'message', 'skill_offered', 'message'],
      ...['model_call', 'tool_call', 'tool_result'],
      ...['model_call', 'tool_call', 'tool_result'],
      ...['model_call', 'message', 'task_step_ended', 'session_ended'],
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

    expect(second.config.name).toBe(runConfigName('Second build'));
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

describe('failure categories', () => {
  const missing = { name: 'Output', type: 'file_exists', path: 'required.txt' };
  const wrong = { name: 'Answer', type: 'final_answer_equals', expected: 'Wrong' };
  const right = { name: 'Total', type: 'final_answer_contains', expected: '42' };
  test.each([
    ['Read a file [canned-model: invalid-arguments]', [wrong], 'invalid_tool_arguments'],
    ['Save the total to required.txt', [missing, right], 'stopped_early'],
    ['State the total', [wrong, right], 'graders_disagree'],
  ] as const)('%s is classified as the expected failure', async (question, checks, category) => {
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
  });
});

test('each installed harness gives a timed trace with usage at the corresponding model calls', async () => {
  const path = '/api/projects/' + platform.project;
  const get = async (p: string) => (await platform.admin.call('GET', p)).body;
  const builds = z
    .array(z.object({ id: z.string(), name: z.string() }))
    .parse(await get('/api/harness-builds'));
  for (const harness of new Set(builds.map((b) => b.name))) {
    const name = 'Inspection ' + harness;
    await platform.admin.ok(201, 'POST', path + '/harness-configs', {
      name,
      reason: 'Inspect the trace',
      harnessBuildId: builds.find((b) => b.name === harness)?.id,
    });
    const trial = await platform.runTrial('Order total', ['House model', name]);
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

describe('ordered TaskSteps', () => {
  async function run(
    name: string,
    inputs: {
      limits?: { tokens?: number; steps?: number };
      stopOnFailure?: boolean;
      expected?: string;
      first?: string;
      firstLimit?: number;
    },
    calls?: number,
  ) {
    const { task } = await createTask(platform.admin, platform.project, {
      key: name,
      reviewMode: 'none',
      tags: { focus: 'History', measures: 'control' },
    });
    const step = (prompt: string, expected: string) => ({
      prompt,
      session: 1,
      answer: { finalAnswer: expected },
      checks: [{ type: 'final_answer_equals', name: 'Reply', expected }],
    });
    const { version } = await saveVersion(platform.admin, task, {
      limits: { steps: calls },
      steps: [
        {
          ...step(inputs.first ?? '[canned-model: chat-turns]', 'First reply.'),
          limits: { steps: inputs.firstLimit },
        },
        {
          ...step('Continue.', inputs.expected ?? 'Second reply.'),
          limits: inputs.limits,
          stopOnFailure: inputs.stopOnFailure,
        },
        step('Withheld prompt.', 'Third reply.'),
      ],
    });
    await accept(platform, version);
    return platform.runTrial(name);
  }
  test('a local token limit fails the trial and skips later instructions, retaining the last reply', async () => {
    const trial = await run('LIMIT-TOKENS', { limits: { tokens: 20 } });
    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    const { output, trace } = lastAttempt(trial);
    expect(output?.finalAnswer).toBe('Second reply.');
    expect(trace).toContainEqual(
      expect.objectContaining({ type: 'limit_reached', limit: 'tokens', value: 20 }),
    );
    expect(trace).toContainEqual(
      expect.objectContaining({ type: 'task_step_skipped', position: 3 }),
    );
    expect(JSON.stringify(trace)).not.toContain('Withheld prompt.');
  });

  test('a TaskStep can spend several model calls but cannot pass its own limit', async () => {
    const trial = await run('LIMIT-CALLS', {
      first: (await platform.readTask('Endless loop')).question,
      firstLimit: 1,
    });
    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    const { trace } = lastAttempt(trial);
    expect(trace).toContainEqual(
      expect.objectContaining({ type: 'limit_reached', limit: 'steps', value: 1 }),
    );
    expect(trace.filter((e) => e.type === 'task_step_skipped').map((e) => e['position'])).toEqual([
      2, 3,
    ]);
  });

  test('the shared call budget is cumulative across TaskSteps', async () => {
    const trial = await run('LIMIT-SHARED', {}, 2);
    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    const { trace } = lastAttempt(trial);
    expect(trace.filter((e) => e.type === 'model_call').map((e) => e['ending'])).toEqual([
      'answered',
      'answered',
      'refused_over_budget',
    ]);
  });

  test.each([true, false])(
    'a failed private assessment follows stopOnFailure=%s',
    async (stopOnFailure) => {
      const trial = await run(stopOnFailure ? 'STOP-EARLY' : 'CARRY-ON', {
        expected: 'Private reference.',
        stopOnFailure,
      });
      expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_wrong_result'));
      const { output, trace } = lastAttempt(trial);
      expect(output?.finalAnswer).toBe(stopOnFailure ? 'Second reply.' : 'Third reply.');
      expect(JSON.stringify(trace)).not.toContain('Private reference.');
      expect(trace.filter((e) => e.type === 'task_step_skipped').map((e) => e['position'])).toEqual(
        stopOnFailure ? [3] : [],
      );
      expect(trace.filter((e) => e.type === 'session_started')).toHaveLength(1);
      expect(trace.filter((e) => e.type === 'task_step_started')).toHaveLength(
        stopOnFailure ? 2 : 3,
      );
    },
  );
});

test('work that always fails is logged by kind and id, and tried less and less often', async () => {
  const { versionId } = await platform.readTask('Order total');
  const id = randomUUID();
  const sql = (command: string) =>
    platform.compose(
      ...['exec', '-T', 'postgres', 'psql', '--username', 'goblet', '--set', 'ON_ERROR_STOP=1'],
      ...['--command', command],
    );
  onTestFinished(async () => {
    await sql(`DELETE FROM "RubricTest" WHERE id = '${id}'`);
  });
  // No route starts a rubric test of a task without a rubric. The worker refuses it every time.
  await sql(`
    INSERT INTO "RubricTest" (id, "versionId", "modelEntryId", "replyIds")
    SELECT '${id}', '${versionId}', id, '{}' FROM "ModelEntry" LIMIT 1`);
  const failures = async () => {
    const log = await platform.compose('logs', '--no-log-prefix', 'orchestrator');
    return log.split(`Task work rubric_test ${id} failed`).length - 1;
  };
  await expect.poll(failures, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await setTimeout(10_000);
  // The waits are 1, 2, 4 and 8 seconds. One try a second would give more than ten.
  expect(await failures()).toBeLessThanOrEqual(6);
});
