import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test } from 'vitest';
import { docker } from './whole-platform.js';
import { scriptHarness } from './platform.js';
import { platform } from './orchestrator-fixture.js';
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
      sha256: 'f5e02aa71e67f41d79023a128ca35bad86cf7b6656967bfe0884b3a3c4325eaf',
    });
    expect(output?.changedFiles).toContainEqual({
      path: 'part-2',
      content: null,
      size: 10000000,
      omitted: 'too_large',
      sha256: 'f5e02aa71e67f41d79023a128ca35bad86cf7b6656967bfe0884b3a3c4325eaf',
    });
    await platform.waitUntilClean();
  });

  test('a trial past its time limit is killed when it does not stop in time', async () => {
    const trial = await platform.runTrial('Frozen harness');

    expect(outcome(trial)).toEqual(oneAttempt('graded', 'failed_out_of_budget'));
    // Killed, so it could not say that its session ended.
    expect(typesIn(lastAttempt(trial)).at(-1)).toBe('limit_reached');
    // Nor could it save its output, so the orchestrator reads what it left behind.
    expect(lastAttempt(trial).output).toMatchObject({
      steps: [
        { position: 1, status: 'budget_reached', finalAnswer: 'I will change the files first.' },
      ],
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

  test('a killed TaskStep compares against retained work and this instruction’s incoming files', async () => {
    const harness = scriptHarness().manifest.name;
    const { question, startingFiles } = await platform.readTask('Frozen harness');
    const task = await platform.addTask({
      startingFiles,
      steps: [
        {
          prompt: 'Write both files. [canned-model: ' + harness + '-binary-output]',
          checks: [{ name: 'Binary', type: 'file_exists', path: 'binary.dat' }],
        },
        {
          session: 2,
          prompt: 'Write the large file. [canned-model: ' + harness + '-large-text]',
          checks: [{ name: 'Large only', type: 'only_changed', paths: ['large.txt'] }],
        },
        {
          session: 3,
          prompt: question,
          files: [
            { path: 'incoming.txt', content: 'new input' },
            { path: 'result.txt', content: 'conflict' },
          ],
          checks: [
            {
              name: 'Last changes',
              type: 'only_changed',
              paths: ['changed.txt', 'removed.txt', 'folder/new.txt', 'hard-link.txt', 'link.txt'],
            },
          ],
        },
      ],
    });
    const trial = await platform.runTrial(task);
    const steps = lastAttempt(trial).output?.steps;
    expect(lastAttempt(trial).trace).toContainEqual(
      expect.objectContaining({
        type: 'task_step_started',
        position: 3,
        introduced_files: ['incoming.txt', 'result.1.txt'],
      }),
    );
    expect(steps?.[2]?.prompt).toBe(question);
    expect(steps?.[1]?.changes?.files).toMatchObject([{ path: 'large.txt', change: 'created' }]);
    expect(steps?.[2]?.status).toBe('budget_reached');
    expect(steps?.[2]?.changes?.files.map((file) => file.path).sort()).toEqual([
      'changed.txt',
      'folder/new.txt',
      'hard-link.txt',
      'link.txt',
      'removed.txt',
    ]);
    expect(trial.checkResults).toMatchObject([
      { outcome: 'passed' },
      { outcome: 'passed' },
      { outcome: 'passed' },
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

  /** Stop the worker with the first reply persisted and the runner waiting for a decision. */
  async function interruptedAtBoundary() {
    const instruction = (prompt: string, expected: string) => ({
      prompt,
      answer: { finalAnswer: expected },
      checks: [{ name: 'Reply', type: 'final_answer_equals' as const, expected }],
    });
    const task = await platform.addTask({
      steps: [
        {
          ...instruction('[canned-model: chat-turns]', 'First reply.'),
          files: [{ path: 'note.txt', content: 'before reset' }],
          stopOnFailure: true,
        },
        {
          ...instruction('Continue.', 'Second reply.'),
          resetWorkspace: true,
          files: [{ path: 'note.txt', content: 'after reset' }],
        },
      ],
    });
    await platform.compose('pause', 'grading');
    try {
      const id = await platform.startTrial(task);
      await platform.waitForTrial(
        id,
        (trial) => trial.attempts[0]?.output?.finalAnswer === 'First reply.',
      );
      const [container] = await platform.trialContainers();
      if (!container) throw new Error('Missing trial container.');
      await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
      onTestFinished(async () => {
        await platform.compose('start', 'orchestrator');
      });
      return { id, container };
    } finally {
      await platform.compose('unpause', 'grading');
    }
  }

  test('a workspace reset interrupted before the next TaskStep starts preserves the saved reply and files', async () => {
    const { id, container } = await interruptedAtBoundary();
    // Reproduce the state between consuming the decision and printing task_step_started.
    await docker([
      'exec',
      container,
      'bash',
      '-c',
      'rm /home/agent/trial-output.json && printf "after reset" > /workspace/note.txt',
    ]);
    await docker(['kill', container]);
    await platform.compose('start', 'orchestrator');

    const trial = await platform.waitForEnd(id);
    expect(trial.attempts[0]).toMatchObject({
      ending: 'not_scored_container_fault',
      output: {
        finalAnswer: 'First reply.',
        changedFiles: [{ path: 'note.txt', content: 'before reset' }],
      },
    });
    expect(trial.result).toBe('passed');
  });

  test('a TaskStep admitted before the worker stops gets its time after the decision is delivered', async () => {
    const { id, container } = await interruptedAtBoundary();
    const attempt = container.replace(platform.name + '-trial-', '');
    // Leave the real gateway one instruction ahead of the runner, as after the
    // first control request succeeded but the worker died before copying the decision.
    const admitted = await platform.runIn(
      'api',
      `
      fetch(process.env.GATEWAY_CONTROL_URL + '/attempts/${attempt}/task-steps', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({position: 2, step_budget: null, token_budget: null}),
      }).then(({ status }) => console.log(status))`,
    );
    expect(admitted).toBe('204');
    await setTimeout(13000);
    await platform.compose('start', 'orchestrator');

    const trial = await platform.waitForEnd(id);
    expect(outcome(trial)).toEqual(oneAttempt('graded', 'passed'));
    expect(lastAttempt(trial).output?.finalAnswer).toBe('Second reply.');
    expect(typesIn(lastAttempt(trial)).filter((type) => type === 'model_call')).toHaveLength(2);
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
      'task_step_started',
      'message',
      'skill_offered',
      'message',
      'model_call',
      'message',
      'task_step_ended',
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
  onTestFinished(() => platform.restart({}));
  await platform.restart({ IMAGE_TAG: 'no-such-tag' });

  const trial = await platform.runTrial('Order total');

  expect(outcome(trial)).toEqual(fourAttempts('not_scored_container_fault'));
  expect(lastAttempt(trial).reason).toContain('no-such-tag');
  expect(trial.checkResults).toEqual([]);
  await platform.waitUntilClean();
});
