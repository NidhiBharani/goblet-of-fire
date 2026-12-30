import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
import { registerAnalysis } from '../src/mcp/analysis.js';

const runId = '00000000-0000-4000-8000-000000000001';
const experimentId = '00000000-0000-4000-8000-000000000002';
const configVersionId = '00000000-0000-4000-8000-000000000003';
const taskVersionId = '00000000-0000-4000-8000-000000000004';
const trialId = '00000000-0000-4000-8000-000000000005';
const second = '00000000-0000-4000-8000-000000000006';
const run = {
  id: runId,
  number: 9,
  experiment: { id: experimentId, name: 'Recall' },
  role: 'baseline',
  configVersion: {
    versionId: configVersionId,
    name: 'Baseline',
    number: 1,
    model: 'Canned',
    harness: { name: 'Pi', version: '1' },
    settings: { instructions: 'PRIVATE' },
  },
  state: 'completed',
  endedAt: null,
  verdict: null,
  scoreVersion: 1,
  costPerTrial: null,
  tokensPerTrial: null,
  medianTime: null,
  totalTrials: 3,
  scoredTrials: 1,
  reliability: { clean: 0, total: 1, value: 0, interval: { level: 0.95, low: 0, high: 0.79345 } },
  passRate: { value: 0, interval: { level: 0.95, low: 0, high: 1 } },
  leftOutTasks: [],
  taskVersions: [{ answer: 'PRIVATE' }],
};
const row = {
  id: trialId,
  runNumber: 9,
  configVersionId,
  taskVersionId,
  index: 1,
  place: 1,
  round: 1,
  state: 'graded',
  startedAt: null,
  taskName: 'Order total',
  result: 'failed_wrong_result',
  countsAs: 'failed',
  category: 'wrong_tool',
};
const check = {
  type: 'unit_tests',
  name: 'Output',
  outcome: 'failed',
  message: 'Exit code 1',
  expected: 'PRIVATE',
  found: 'PRIVATE',
  looked_at: 'PRIVATE',
};
const trial = {
  id: trialId,
  result: row.result,
  category: row.category,
  state: row.state,
  task: { name: row.taskName, versionId: taskVersionId },
  config: run.configVersion,
  diagnoses: [{ cause: 'model', source: 'oracle', note: 'Wrong output.' }],
  totals: { modelCalls: 1, inputTokens: 0, outputTokens: null, costUsd: 0 },
  attempts: [
    {
      number: 1,
      ending: row.result,
      output: {
        finalAnswer: 'Wrong.',
        changedFiles: ['PRIVATE'],
        steps: [
          {
            position: 1,
            status: 'completed',
            prompt: 'Order amount?',
            finalAnswer: 'Wrong.',
            changes: 'PRIVATE',
          },
        ],
      },
      trace: [{ type: 'memory_loaded', text: 'PRIVATE' }],
    },
  ],
  grading: {
    score: 0,
    passMark: 80,
    reason: '1 of 1 checks did not pass.',
    answer: 'PRIVATE',
    assessments: [
      { step: 1, checks: [check], criteria: [], answer: 'PRIVATE' },
      {
        step: null,
        checks: [],
        criteria: [
          {
            id: 'total',
            text: 'Name the amount',
            required: true,
            met: false,
            reason: 'Wrong value',
            quote: 'Wrong.',
            weight: 1,
            passExample: 'PRIVATE',
          },
        ],
      },
    ],
  },
};
const rows = [
  row,
  { ...row, id: second, result: 'failed_awaiting_diagnosis', category: 'unknown' },
  {
    ...row,
    id: '00000000-0000-4000-8000-000000000007',
    result: 'not_scored_platform_fault',
    countsAs: 'not-scored',
    category: null,
  },
  { ...row, id: '00000000-0000-4000-8000-000000000008', configVersionId: second, runNumber: 10 },
];

async function connect(read: (path: string) => unknown) {
  const server = new McpServer({ name: 'goblet', version: '1' });
  registerAnalysis(server, (method, path) => {
    expect(method).toBe('GET');
    return Promise.resolve(read(path));
  });
  const client = new Client({ name: 'reader', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  return async (name: string, args: Record<string, unknown>, error = false): Promise<unknown> => {
    const response = await client.callTool({ name, arguments: args });
    const text = z.tuple([z.object({ text: z.string() })]).parse(response.content)[0].text;
    expect(Boolean(response.isError), text).toBe(error);
    expect(text).not.toContain('PRIVATE');
    return error ? text : JSON.parse(text);
  };
}

test('a run counts each result once, distinguishes page usage and reads only the requested trial page', async () => {
  const calls: string[] = [];
  const invoke = await connect((path) => {
    calls.push(path);
    if (path.startsWith('/runs/' + runId + '?')) return run;
    if (path.startsWith('/experiments/' + experimentId + '/trials')) return rows;
    if (path === '/trials/' + trialId) return trial;
    if (path === '/trials/' + second)
      return {
        ...trial,
        id: second,
        result: 'failed_awaiting_diagnosis',
        diagnoses: [],
        totals: { modelCalls: 1, inputTokens: 5, outputTokens: 4, costUsd: null },
      };
    throw Error('Unexpected read ' + path);
  });
  expect(await invoke('get_run', { runId, limit: 2, awaitingDiagnosis: 'left-out' })).toMatchObject(
    {
      run: {
        passRate: { value: 0 },
        tokensPerTrial: null,
        reliability: run.reliability,
        scoredTrials: 1,
        totalTrials: 3,
      },
      counts: { total: 3, scored: 1, passed: 0, failed: 1, notScored: 2, awaitingDiagnosis: 1 },
      evidence: {
        total: 3,
        nextOffset: 2,
        causes: { model: 1 },
        usage: {
          inputTokens: { total: 5, unknownTrials: 0 },
          outputTokens: { total: null, knownSubtotal: 4, unknownTrials: 1 },
          costUsd: { total: null, knownSubtotal: 0, unknownTrials: 1 },
        },
        trials: [
          {
            trialId,
            score: 0,
            diagnosis: { source: 'oracle' },
            assessments: {
              items: [
                { step: 1, checks: { failed: 1 } },
                { step: null, criteria: { unmet: 1 } },
              ],
            },
          },
          { trialId: second, diagnosis: null },
        ],
      },
    },
  );
  expect(calls).toHaveLength(4);
});

test('trial evidence pages by step without answer keys, hidden suite output, raw files or memory', async () => {
  const invoke = await connect((path) => {
    expect(path).toBe('/trials/' + trialId + '?scoring=recorded');
    return trial;
  });
  expect(await invoke('get_trial', { trialId, scoring: 'original', limit: 1 })).toMatchObject({
    assessments: {
      nextOffset: 1,
      items: [
        { step: 1, prompt: 'Order amount?', reply: 'Wrong.', checks: { types: { unit_tests: 1 } } },
      ],
    },
  });
  expect(
    await invoke('get_trial', { trialId, scoring: 'original', offset: 1, limit: 1 }),
  ).toMatchObject({
    trialId,
    score: 0,
    passMark: 80,
    finalAnswer: 'Wrong.',
    totals: { inputTokens: 0, outputTokens: null, costUsd: 0 },
    assessments: {
      total: 2,
      nextOffset: null,
      items: [
        { step: null, criteria: { unmet: 1, items: [{ id: 'total', reason: 'Wrong value' }] } },
      ],
    },
  });
});

test('list_runs scopes shared tasks and figures to the experiment before pagination', async () => {
  const invoke = await connect((path) => {
    const query = new URL(path, 'https://example.test');
    expect(query.pathname).toBe('/runs');
    expect(query.searchParams.get('experiment')).toBe(experimentId);
    return {
      runs: [run, { ...run, id: second }],
      sharedTasks: [{ taskId: taskVersionId }],
      leftOutTasks: [],
    };
  });
  expect(await invoke('list_runs', { experimentId, offset: 1, limit: 1 })).toMatchObject({
    total: 2,
    sharedTaskCount: 1,
    leftOutTaskCount: 0,
    runs: [{ id: second, passRate: { value: 0 } }],
  });
});

test('run history and comparisons keep server direction and make no verdict for an exploratory pair', async () => {
  const invoke = await connect((path) => {
    const query = new URL(path, 'https://example.test');
    if (query.pathname === '/runs') {
      expect(query.searchParams.get('model')).toBe('Canned & other');
      return { runs: [run, { ...run, id: second }], sharedTasks: [], leftOutTasks: [] };
    }
    expect(query.pathname).toBe('/runs/compare');
    expect(query.searchParams.get('a')).toBe(second);
    return {
      a: run,
      b: { ...run, id: second },
      planned: false,
      verdict: 'no_verdict',
      oneThingChanged: false,
      differences: [
        { part: 'settings', name: 'Instructions', before: 'PRIVATE', after: 'PRIVATE' },
      ],
      taskChanges: [],
      leftOutTasks: [],
    };
  });
  expect(await invoke('list_runs', { model: 'Canned & other', offset: 1, limit: 1 })).toMatchObject(
    { total: 2, runs: [{ id: second }] },
  );
  expect(await invoke('compare_runs', { a: second, b: runId })).toMatchObject({
    a: { id: runId },
    b: { id: second },
    planned: false,
    verdict: 'no_verdict',
  });
});

test('trial discovery handles pending and cancelled trials and preserves project permission refusals', async () => {
  const invoke = await connect((path) => {
    if (path === '/experiments/' + experimentId + '/trials')
      return [
        { ...row, result: undefined, countsAs: undefined, state: 'running' },
        { ...row, result: null, countsAs: null, state: 'cancelled' },
      ];
    throw Error('Goblet HTTP 403 experiment.view');
  });
  expect(await invoke('list_trials', { experimentId })).toMatchObject({
    counts: { total: 2, pending: 1, cancelled: 1, scored: 0 },
  });
  expect(await invoke('get_run', { runId }, true)).toContain('403 experiment.view');
});

test('the recorded demo includes a step score of zero and missing prices on the baseline', async () => {
  const recording = z
    .record(z.string(), z.unknown())
    .parse(JSON.parse(readFileSync(new URL('../demo/recording.json', import.meta.url), 'utf8')));
  const invoke = await connect(
    (path) => recording[new URL(path, 'https://example.test').pathname.slice(1)],
  );
  const { runs } = z
    .object({ runs: z.array(z.object({ id: z.guid(), role: z.string() })) })
    .parse(await invoke('list_runs', {}));
  const baseline = runs.find((r) => r.role === 'baseline');
  if (!baseline) throw Error('Missing baseline');
  expect(await invoke('get_run', { runId: baseline.id, limit: 1 })).toMatchObject({
    counts: { total: 10, failed: 10, passed: 0 },
    evidence: {
      total: 10,
      nextOffset: 1,
      usage: { costUsd: { total: null, knownSubtotal: null, unknownTrials: 1 } },
      trials: [{ score: 0, assessments: { items: [{ step: 1, score: 0, passed: false }] } }],
    },
  });
});
