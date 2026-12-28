import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  validationSchema,
  privateDraftSchema,
  importPreviewSchema,
  taskVersionSchema,
} from '../src/tasks/task.schema.js';
import { scriptHarness } from './platform.js';
import { lastAttempt, toolOutput } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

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

describe('task validation and offline suites', () => {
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
    const target = path('task-imports?taskSetId=' + platform.project);
    const { token } = importPreviewSchema.parse((await platform.admin.upload(target, upload)).body);
    const drafts = await platform.admin.upload(target + '&confirm=' + token, upload);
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
