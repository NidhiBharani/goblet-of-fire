import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  validationSchema,
  privateDraftSchema,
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
    return finished(target, restart);
  }
  async function finished(target: string, restart = false) {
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
  test('Oracle validation checks saved reference and example evidence without a configured Judge', async () => {
    const { taskId } = privateDraftSchema.parse(
      (
        await call('POST', 'tasks', {
          key: 'ORACLE-VALIDATE',
          name: 'Oracle totals',
          taskSetId: platform.project,
          reviewMode: 'none',
          tags: { focus: 'Arithmetic', measures: 'control' },
        })
      ).body,
    );
    const assessment = {
      criteria: [{ id: 'total', text: 'States 42', weight: 0.17 }],
      answer: { finalAnswer: '42', goodReplies: ['Total 42'], badReplies: ['41'] },
    };
    const task = 'tasks/' + taskId;
    await call('PUT', task + '/draft', {
      ...assessment,
      steps: [
        {
          ...assessment,
          prompt: 'Give the total.',
          checks: [{ name: 'Total', type: 'final_answer_equals', expected: '42' }],
        },
      ],
    });
    const { versionId } = taskVersionSchema.parse(
      (await call('POST', task + '/versions', { note: 'Check totals', basedOnVersionId: null }))
        .body,
    );
    const base = 'task-versions/' + versionId;
    const oracle = base + '/oracle-validation';
    expect((await platform.engineer.call('GET', path(oracle))).status).toBe(403);
    expect((await call('GET', oracle)).body).toMatchObject({
      versionId,
      state: null,
      assessments: ['1', 'task'].flatMap((scope) => [
        { id: scope + ':reference', reply: '42' },
        { id: scope + ':good:1', reply: 'Total 42' },
        { id: scope + ':bad:1', reply: '41' },
      ]),
    });
    const total = { id: 'total', met: true, reason: 'Correct sum', quote: '42' };
    const assessments = ['1', 'task'].flatMap((scope) => [
      { id: scope + ':reference', marks: [total] },
      { id: scope + ':good:1', marks: [total] },
      {
        id: scope + ':bad:1',
        marks: [{ id: 'total', met: false, reason: 'Wrong sum', quote: '41' }],
      },
    ]);
    expect((await call('POST', oracle, { assessments: assessments.slice(1) })).status).toBe(400);
    expect(
      (
        await call('POST', oracle, {
          assessments: [
            ...assessments.slice(1),
            { id: '1:reference', marks: [{ ...total, quote: 'not present' }] },
          ],
        })
      ).status,
    ).toBe(400);
    expect((await call('GET', oracle)).body).toMatchObject({ state: null, checks: [] });
    expect(await call('POST', oracle, { assessments })).toMatchObject({
      status: 201,
      body: { state: 'waiting' },
    });
    const checked = await finished(base + '/validation');
    expect(checked.state).toBe('passed');
    expect(checked.checks).toHaveLength(8);
    expect(checked.checks.every((c) => c.outcome === 'passed' && c.judgeCalibrated === false)).toBe(
      true,
    );
    expect(checked.checks[0]?.grade).toMatchObject({
      checks: [{ outcome: 'passed' }],
      rubric_result: { score: 100 },
    });
    expect(checked.checks[1]?.grade).toMatchObject({ passed: false, rubric_result: { score: 0 } });
    const wrong = assessments.map((a) =>
      a.id === 'task:bad:1' ? { ...a, marks: [{ ...total, quote: '41' }] } : a,
    );
    expect((await call('POST', oracle, { assessments: wrong })).status).toBe(201);
    const failed = await finished(base + '/validation');
    expect(failed.state).toBe('failed');
    expect(failed.checks.at(-1)).toMatchObject({ name: 'bad_replies', outcome: 'failed' });
    expect((await validate(versionId)).checks[0]?.outcome).toBe('not_run');
  });
  test('a later failed reference cannot be hidden by a passing whole-task assessment', async () => {
    const { taskId } = privateDraftSchema.parse(
      (
        await call('POST', 'tasks', {
          key: 'TWO-STEPS',
          taskSetId: platform.project,
          name: 'Two totals',
          reviewMode: 'none',
          tags: { focus: 'Arithmetic', measures: 'control' },
        })
      ).body,
    );
    const check = { type: 'final_answer_equals', name: 'Total', expected: '42' };
    await call('PUT', 'tasks/' + taskId + '/draft', {
      steps: [
        {
          prompt: 'Create a file.',
          answer: { files: [{ path: 'a.txt', content: '42' }] },
          checks: [{ name: 'File', type: 'file_exists', path: 'a.txt' }],
        },
        { prompt: 'Return its contents.', answer: { finalAnswer: 'wrong' }, checks: [check] },
      ],
      checks: [check],
      answer: { finalAnswer: '42' },
    });
    const saved = taskVersionSchema.parse(
      (
        await call('POST', 'tasks/' + taskId + '/versions', {
          note: 'Review references',
          basedOnVersionId: null,
        })
      ).body,
    );
    expect(await validate(saved.versionId)).toMatchObject({
      state: 'failed',
      checks: [
        { step: 1, name: 'reference_solution', outcome: 'passed' },
        { step: 1, name: 'untouched_workspace', outcome: 'passed' },
        { step: 2, name: 'reference_solution', outcome: 'failed' },
        { step: 2, name: 'untouched_workspace', outcome: 'passed' },
        { name: 'reference_solution', outcome: 'passed' },
        { name: 'untouched_workspace', outcome: 'passed' },
      ],
    });
    expect((await call('POST', 'task-versions/' + saved.versionId + '/ready')).status).toBe(409);
  });
  test('running and replacing a task only after each reference and negative control is validated', async () => {
    const first = privateDraftSchema.parse(
      (
        await call('POST', 'tasks', {
          key: 'SUM-01',
          name: 'Add three amounts',
          taskSetId: platform.project,
          reviewMode: 'none',
          tags: { focus: 'Arithmetic', measures: 'control' },
        })
      ).body,
    );
    const task = 'tasks/' + first.taskId;
    const step = {
      prompt: 'Add 12, 9 and 21. Reply exactly “The total is N.” with N replaced by the sum.',
      reasoning: '12 plus 9 plus 21 equals 42.',
      checks: [{ name: 'Total', type: 'final_answer_equals', expected: 'The total is 42.' }],
      answer: { finalAnswer: 'The total is 42.' },
    };
    const draft = (changes: object) =>
      call('PUT', task + '/draft', {
        limits: { steps: 2, minutes: 1, memoryGb: 2 },
        steps: [{ ...step, ...changes }],
      });
    await draft({});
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
    await draft({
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
    await draft({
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
    await draft({ answer: { finalAnswer: 'wrong' } });
    const bad = await save(unmarked);
    expect(await validate(bad)).toMatchObject({
      state: 'failed',
      checks: [
        { outcome: 'failed', grade: { checks: [{ found: 'wrong' }] } },
        { outcome: 'passed' },
      ],
    });
    await draft({
      checks: [...step.checks, suite('sleep 2; pytest -q')],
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
      sha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89',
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
