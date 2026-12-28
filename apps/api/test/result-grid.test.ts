import { expect, test } from 'vitest';
import { z } from 'zod';
import { madeExperimentSchema } from '../src/experiments/experiment.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { platform, listed, start, waitForResults, recall } from './result-fixture.js';

test('the twelve main tasks of one agent have a planned verdict beside the grid of both agents', async () => {
  const address = await makeDraft(platform.admin, platform.project, {
    main: [...recall, 'Recall 11, both models', 'Recall 12, both models'],
    other: ['Report 12, neither model'],
  });
  const { plan, name } = await readExperiment(platform.admin, address);
  const [shop, code] = plan.agentIds ?? [];
  const compared = plan.compared.map((one) => ({ ...one, verdictAgentIds: [shop] }));
  expect(
    (await platform.admin.call('PUT', address, { name, plan: { ...plan, compared } })).status,
  ).toBe(200);
  expect((await platform.admin.call('POST', `${address}/start`, { seed: 7 })).status).toBe(202);

  const { countedAsFailures: results } = await waitForResults(address);
  // Ten +1s and two ties, both overall and on Shop. Holm counts the two tests.
  expect(results.method.comparisons).toBe(2);
  expect(results.comparisons[0]).toMatchObject({
    verdict: 'better',
    main_tasks: { corrected_p_value: 4 / 1024 },
    groups: [
      {
        grouping: 'agent',
        group: shop,
        verdict: 'better',
        main_tasks: { tasks: 12, corrected_p_value: 4 / 1024 },
      },
      {
        grouping: 'agent',
        group: code,
        verdict: 'no_verdict',
        stopped_by: [{ rule: 'too_few_main_tasks', main_tasks: 0 }, { rule: 'not_planned' }],
      },
    ],
  });
  const [baseline, config] = results.configs;
  expect(baseline?.groups).toMatchObject([
    { group: shop, pass_rate: { value: 2 / 12 }, changes: null },
    { group: code, pass_rate: { value: 0 }, changes: null },
  ]);
  expect(config).toMatchObject({
    pass_rate: { value: 12 / 13, interval: { level: 0.95 } },
    groups: [
      {
        group: shop,
        pass_rate: { value: 1, interval: { level: 0.95 } },
        main_pass_rate: { value: 1 },
        other_pass_rate: { state: 'missing' },
        changes: { pass_rate: 1 - 2 / 12, main_pass_rate: 1 - 2 / 12, other_pass_rate: null },
        figures: { median_duration_ms: { state: 'known' }, tokens_per_trial: { state: 'known' } },
      },
      {
        group: code,
        pass_rate: { value: 0 },
        other_pass_rate: { value: 0 },
        changes: { pass_rate: 0 },
      },
    ],
  });
  expect(results.variations).toEqual([
    {
      grouping: 'agent',
      config: compared[0]?.configVersionId,
      highest: { group: shop, pass_rate: 1 },
      lowest: { group: code, pass_rate: 0 },
      difference: 1,
    },
  ]);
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
