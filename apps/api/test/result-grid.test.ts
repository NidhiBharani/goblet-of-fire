import { expect, test } from 'vitest';
import { z } from 'zod';
import { madeExperimentSchema } from '../src/experiments/experiment.schema.js';
import { configVersionListSchema, configVersionSchema } from '../src/configs/config.schema.js';
import { profileSchema } from '../src/profiles/profile.schema.js';
import { taskResultsSchema } from '../src/experiments/results.schema.js';
import {
  platform,
  listed,
  readResults,
  start,
  waitForResults,
  waitFor,
  recall,
} from './result-fixture.js';

const prompt =
  'The refund limit changed from 40 to 42. Which approval reference applies to a refund of 41? [canned-model: recall-reference]';

async function tryRefundConfig(root: string, previousId: string, selectedId: string) {
  const { admin } = platform;
  const id = z.object({ id: z.guid() });
  const deployments = root + '/deployments';
  async function deploy(channel: 'chat' | 'api') {
    const created = await admin.call('POST', deployments, {
      name: 'Refunds ' + channel,
      channel,
      configVersionId: previousId,
      enabled: true,
      confirmed: true,
    });
    expect(created.status).toBe(201);
    return id.parse(created.body).id;
  }
  const chatId = await deploy('chat');
  const apiId = await deploy('api');
  const api = deployments + '/' + apiId;
  const issued = await admin.call('POST', api + '/api-keys', { name: 'Orders', details: false });
  const app = id.extend({ key: z.string() }).parse(issued.body);
  const origin = 'http://' + (await platform.address('api', 3000));
  async function askApi() {
    const response = await fetch(origin + '/api/v1/deployments/' + apiId + '/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + app.key },
      body: JSON.stringify({ message: prompt, session: 'refund' }),
    });
    const body: unknown = await response.json();
    return { status: response.status, body };
  }

  async function askInChat(deploymentId: string | null) {
    const input = deploymentId ? { deploymentId } : { configVersionId: selectedId };
    const created = await admin.call('POST', root + '/chats', input);
    expect(created).toMatchObject({
      status: 201,
      body: { deploymentId, configVersionId: selectedId, config: { version: 4 } },
    });
    const path = root + '/chats/' + id.parse(created.body).id;
    try {
      expect((await admin.call('POST', path + '/messages', { text: prompt })).status).toBe(202);
      await expect
        .poll(async () => (await admin.call('GET', path)).body, { timeout: 60_000 })
        .toMatchObject({ state: 'ready', sessions: [{ replies: [{ reply: 'Blue.' }] }] });
      if (!deploymentId) expect((await platform.engineer.call('GET', path)).status).toBe(404);
    } finally {
      await admin.call('POST', path + '/end');
    }
  }

  try {
    const before = await admin.call('GET', deployments);
    await askInChat(null);
    expect((await admin.call('GET', deployments)).body).toEqual(before.body);
    const switched = await admin.call('PUT', deployments + '/' + chatId, {
      configVersionId: selectedId,
      confirmed: true,
    });
    expect(switched.status).toBe(200);
    expect(await askApi()).toMatchObject({
      status: 200,
      body: { reply: 'Unknown.', config: { name: 'Shop assistant setup', version: 3 } },
    });
    const disabled = await admin.call('PUT', api, { enabled: false, confirmed: true });
    expect(disabled.status).toBe(200);
    expect(await askApi()).toMatchObject({
      status: 409,
      body: { error: { code: 'deployment_disabled' } },
    });
    await askInChat(chatId);
  } finally {
    await admin.call('DELETE', api + '/api-keys/' + app.id);
  }
}

test('one task shows all fifteen trials and the pinned profiles before a Chat-only release', async () => {
  const root = '/api/projects/' + platform.project;
  const versions = configVersionListSchema.parse(
    (await platform.admin.call('GET', root + '/config-versions')).body,
  );
  const baseline = versions.find((c) => c.name === 'House config');
  if (!baseline) throw new Error('Missing baseline');
  const reason = 'Compare profiles';
  const { harnessBuildId, modelEntryId, settings } = baseline;
  const save = async (path: string, change: object) =>
    configVersionSchema.parse(
      (
        await platform.admin.call('POST', root + '/configs' + path, {
          harnessBuildId,
          modelEntryId,
          reason,
          ...change,
        })
      ).body,
    );
  // Version 3 matches the baseline. Version 4 changes only the profile.
  let previous = await save('', {
    name: 'Shop assistant setup',
    settings: { ...settings, stepBudget: 10 },
  });
  const shopVersions = '/' + previous.configId + '/versions';
  for (const stepBudget of [20, settings.stepBudget]) {
    previous = await save(shopVersions, {
      configVersionId: previous.versionId,
      settings: { ...settings, stepBudget },
    });
  }
  expect(previous.number).toBe(3);
  const profiles = [];
  for (const name of ['Shop assistant', 'File analyst']) {
    const shop = name === 'Shop assistant';
    const profile = profileSchema.parse(
      (
        await platform.admin.call('POST', root + '/profiles', {
          name,
          harnessName: baseline.harness.name,
          instructions: 'Use the refund limit as ' + name + (shop ? '. Reference is blue.' : '.'),
          reason,
        })
      ).body,
    );
    profiles.push(profile);
    const config = await save(shop ? shopVersions : '', {
      ...(shop ? { configVersionId: previous.versionId } : { name: name + ' setup' }),
      settings: { ...settings, profiles: { mode: 'named', profileVersionId: profile.versionId } },
    });
    expect(config.model).toBe(baseline.model);
  }
  const name = 'Apply a changed refund limit';
  const { taskId } = z.object({ taskId: z.guid() }).parse(
    (
      await platform.admin.call('POST', root + '/tasks', {
        taskSetId: platform.project,
        key: 'REFUND',
        name,
        reviewMode: 'none',
        tags: { focus: 'Refunds', measures: 'memory' },
      })
    ).body,
  );
  const path = root + '/tasks/' + taskId;
  await platform.admin.call('PUT', path + '/draft', {
    sessions: [{ prompt }],
    answer: { finalAnswer: 'Blue.' },
    checks: [{ name: 'Updated limit', type: 'final_answer_equals', expected: 'Blue.' }],
  });
  const { versionId } = z.object({ versionId: z.guid() }).parse(
    (
      await platform.admin.call('POST', path + '/versions', {
        basedOnVersionId: null,
        note: 'Changed limit',
      })
    ).body,
  );
  const version = root + '/task-versions/' + versionId;
  expect((await platform.admin.call('POST', version + '/validation')).status).toBe(201);
  await waitFor('validation', async () => {
    const { state } = z
      .object({ state: z.string() })
      .parse((await platform.admin.call('GET', version + '/validation')).body);
    if (state === 'failed') throw new Error('The refund answer did not validate');
    return state === 'passed' || undefined;
  });
  expect((await platform.admin.call('POST', version + '/ready')).status).toBe(201);
  expect(
    (
      await platform.admin.call('POST', root + '/task-sets/' + platform.project + '/versions', {
        note: 'Add refunds',
      })
    ).status,
  ).toBe(201);
  const address = await start({
    main: [name],
    compared: ['Shop assistant setup', 'File analyst setup'],
    trialsPerTask: { main: 5, other: 1 },
  });
  const { countedAsFailures: results, taskSetVersionId } = await waitForResults(address);
  expect(results.method.comparisons).toBe(2);
  for (const comparison of results.comparisons) {
    expect(comparison).toMatchObject({
      verdict: 'no_verdict',
      stopped_by: [{ rule: 'too_few_main_tasks', main_tasks: 1, needed: 10 }],
    });
  }
  for (const profile of profiles) {
    expect(
      (
        await platform.admin.call('POST', root + '/profiles/' + profile.id + '/versions', {
          instructions: 'A different policy',
          reason,
        })
      ).status,
    ).toBe(201);
  }
  const viewer = await platform.decisionMaker();
  const { body } = await viewer.call('GET', address + '/results/tasks');
  expect(JSON.stringify(body)).not.toContain('Use the refund limit as');
  const tasks = taskResultsSchema.parse(body);
  expect(tasks).toMatchObject([{ name, taskVersionId: versionId }]);
  const rows = tasks[0]?.configs ?? [];
  expect(rows).toMatchObject([
    { config: { name: 'House config', number: 1 }, profile: null },
    ...profiles.map(({ name, versionId }) => ({
      config: { name: name + ' setup', number: name === 'Shop assistant' ? 4 : 1 },
      profile: { name, versionId, number: 1 },
    })),
  ]);
  const snapshot = await platform.admin.call('GET', address + '/report');
  expect(snapshot.body).toMatchObject({
    taskVersions: [
      {
        name,
        versionId,
        number: 1,
        configs: [
          { configVersionId: baseline.versionId, profile: null },
          ...profiles.map(({ name, versionId }) => ({ profile: { name, versionId, number: 1 } })),
        ],
      },
    ],
  });
  expect(JSON.stringify(snapshot.body)).not.toContain('Use the refund limit as');
  const exported = await viewer.call('GET', address + '/export?format=json');
  const file = z
    .object({
      taskSet: z.object({ id: z.guid(), number: z.number() }),
      trials: z.array(z.looseObject({ configVersionId: z.guid() })),
    })
    .parse(exported.body);
  expect(file.taskSet.id).toBe(taskSetVersionId);
  for (const row of rows)
    expect(file.trials.find((t) => t.configVersionId === row.configVersionId)).toMatchObject({
      taskVersionId: versionId,
      profile: row.profile,
    });
  for (const row of rows) {
    expect(row.countedAsFailures).toMatchObject({
      passed: row.profile?.name === 'Shop assistant' ? 5 : 0,
      scored: 5,
      notScored: 0,
      tokens: 4560,
      costUsd: null,
    });
    expect(row.countedAsFailures?.durationMs).toBeGreaterThan(0);
    expect(row.trials).toHaveLength(5);
  }
  const selected = rows.find((row) => row.countedAsFailures?.passed === 5);
  if (!selected) throw new Error('No config passed all five refund trials');
  await tryRefundConfig(root, previous.versionId, selected.configVersionId);
  expect((await viewer.call('GET', address + '/results/tasks')).body).toEqual(body);
  expect(await readResults(address)).toMatchObject({ countedAsFailures: results });
});

test.each(['measure', 'grader', 'off'] as const)(
  'the grid uses locked grouping %s and leaves unknown costs and missing rates empty',
  async (groupBy) => {
    // All tasks use the same check type. Slow check has two checks of that type.
    const address = await start({
      main: ['Missing price', 'Slow check'],
      other: ['Recall 11, both models'],
      analysis: { groupBy },
    });
    const { countedAsFailures, leftOut } = await waitForResults(address);
    const tasks = taskResultsSchema.parse(
      (await platform.admin.call('GET', address + '/results/tasks')).body,
    );
    const slow = tasks.find((t) => t.name === 'Slow check');
    expect(slow?.configs).toHaveLength(2);
    for (const config of slow?.configs ?? []) {
      expect(config.countedAsFailures).toMatchObject({ passed: 0, scored: 1, notScored: 0 });
      expect(config.leftOut).toMatchObject({
        passed: 0,
        scored: 0,
        notScored: 1,
        costUsd: null,
        tokens: null,
        durationMs: null,
      });
    }
    for (const config of countedAsFailures.configs) {
      if (groupBy === 'off') {
        expect(config.groups).toEqual([]);
      } else {
        const expected =
          groupBy === 'measure'
            ? [
                { group: 'control', pass_rate: { value: 0.5 } },
                { group: 'memory', pass_rate: { value: 1 } },
              ]
            : [{ group: 'final_answer_matches', pass_rate: { value: 2 / 3 } }];
        expect(config.groups).toMatchObject(expected.map((one) => ({ ...one, grouping: groupBy })));
        expect(config.groups[0]?.figures.cost_per_trial_usd).toMatchObject({ state: 'missing' });
        expect(config.groups[0]?.changes?.cost_per_trial_usd ?? null).toBeNull();
      }
    }
    if (groupBy !== 'off') {
      expect(leftOut.configs[0]?.groups[0]?.pass_rate).toMatchObject({ value: 1 });
    }
  },
);

test('cancelling the experiment stops the verdict in both forms even when no trial ended', async () => {
  await platform.compose('pause', 'orchestrator');
  let address: string;
  try {
    address = await start({ main: ['Recall 01, second model only'] });
    await platform.admin.call('POST', address + '/pause');
    const runs = '/api/projects/' + platform.project + '/runs';
    expect(
      z.object({ runs: z.array(z.unknown()) }).parse((await platform.admin.call('GET', runs)).body)
        .runs[0],
    ).toMatchObject({ state: 'paused', passRate: null, verdict: null });
    expect((await platform.admin.call('POST', `${address}/cancel`)).status).toBe(200);
  } finally {
    await platform.compose('unpause', 'orchestrator');
  }
  const { countedAsFailures, leftOut } = await waitForResults(address);
  expect(
    z
      .object({ runs: z.array(z.unknown()) })
      .parse((await platform.admin.call('GET', '/api/projects/' + platform.project + '/runs')).body)
      .runs[0],
  ).toMatchObject({ verdict: 'no_verdict' });
  expect(await listed(address)).toMatchObject({ state: 'cancelled', verdicts: [] });
  for (const form of [countedAsFailures, leftOut]) {
    expect(form.comparisons[0]).toMatchObject({
      verdict: 'no_verdict',
      main_tasks: null,
      stopped_by: [
        {
          rule: 'cancelled',
          fix: 'Run the experiment again: a cancelled one never gets a verdict.',
        },
      ],
    });
  }
});
test('a repeat of a completed experiment reaches the same verdicts with a fresh seed', async () => {
  const address = await start({ main: recall });
  const original = await waitForResults(address);
  const { id } = madeExperimentSchema.parse(
    (await platform.admin.call('POST', address + '/repeats')).body,
  );
  const again = await waitForResults(`/api/projects/${platform.project}/experiments/${id}`);
  for (const form of ['countedAsFailures', 'leftOut'] as const) {
    expect(again[form].method.seed).not.toBe(original[form].method.seed);
    expect(again[form].comparisons.map((one) => one.verdict)).toEqual(
      original[form].comparisons.map((one) => one.verdict),
    );
    expect(again[form].comparisons[0]?.verdict).toBe('better');
  }
});
