import { containsRow } from './contains-row.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { expect, test } from 'vitest';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { readExperiment } from './experiment-drafts.js';
import { platform, start, waitForResults } from './result-fixture.js';

test('the dashboard follows decisions, the budget and the archived experiment', async () => {
  const dashboard = '/api/projects/' + platform.project + '/dashboard';
  const load = async () =>
    dashboardSchema.parse((await platform.admin.call('GET', dashboard)).body);
  expect(await load()).toMatchObject({
    runs: [],
    latestVerdicts: [],
    decisionRequired: null,
    baselinePassRate: { value: null },
    costPerTrial: { value: null },
    budgetUsed: { period: new Date().toISOString().slice(0, 7), comparedWith: 'No budget set' },
  });
  const address = await start({
    main: ['Recall 01, second model only'],
    compared: ['Second model', 'Second build'],
  });
  await waitForResults(address);
  const get = async (path: string) => (await platform.admin.call('GET', path)).body;
  const report = address + '/report';
  const chosenTrialIds = experimentTrialsSchema
    .parse(await get(address + '/trials'))
    .slice(0, 2)
    .map((t) => t.id);
  const text = {
    recommendation: 'Use the second model',
    conclusion: 'More tasks passed.',
    notes: 'Check diagnosis.',
    chosenTrialIds,
  };
  expect((await platform.admin.call('PUT', report, text)).status).toBe(200);
  expect((await platform.admin.call('POST', report + '/publish')).status).toBe(201);
  await platform.admin.call('PUT', report, { ...text, notes: 'Updated' });
  expect((await platform.admin.call('POST', report + '/publish')).body).toMatchObject({
    number: 2,
    notes: 'Updated',
  });
  const item = address.replace('/experiments/', '/items/experiment/');
  const { plan } = await readExperiment(platform.admin, address);
  const budgetPath = '/api/projects/' + platform.project + '/budget';
  await platform.admin.call('PUT', budgetPath, { amountUsd: 50 });
  const view = await load();
  const monthly = projectBudgetSchema.parse(await get(budgetPath));
  await platform.admin.call('PUT', budgetPath, { amountUsd: null });
  expect(view.budgetUsed).toEqual({
    value: monthly.spentUsd,
    period: monthly.month,
    comparedWith: 50,
    unknownPriceCalls: monthly.unknownPriceCalls,
  });
  expect(view.runs.map((r) => r.number)).toEqual([1, 2, 3]);
  const reportAt = report.slice(4) + '/versions/2';
  expect(view.decisionRequired).toMatchObject({ openAt: reportAt, number: 2 });
  expect(view.pendingActions.some((a) => a.kind === 'decision' && a.openAt === reportAt)).toBe(
    true,
  );
  expect(view.runs[0]).toMatchObject({
    role: 'baseline',
    tokensPerTrial: { interval: { level: 0.95 } },
    medianTime: { interval: { level: 0.95 } },
    reliability: { clean: 1, total: 1, value: 1, interval: { high: 1 } },
    scoredTrials: 1,
    totalTrials: 1,
    verdict: 'no_verdict',
    openAt: address.slice(4) + '/results',
    whatWasTried: plan.hypothesis,
  });
  const textValue: unknown = expect.any(String);
  expect(view.baselinePassRate).toMatchObject({ value: 0, period: textValue });
  expect(view.costPerTrial.period).toBeTruthy();
  expect(view.byConfigAndAgent).toHaveLength(3);
  expect(view.byConfigAndAgent.every((row) => row.agents.length === 0)).toBe(true);
  const engineerView = dashboardSchema.parse((await platform.engineer.call('GET', dashboard)).body);
  expect(
    engineerView.pendingActions.some((a) => a.kind === 'decision' || a.kind === 'access_request'),
  ).toBe(false);
  const decisions = report + '/versions/2/decisions';
  for (const decision of ['keep', 'drop', 'more_evidence']) {
    expect(
      (await platform.admin.call('POST', decisions, { decision, reason: 'Costs changed' })).status,
    ).toBe(201);
  }
  expect((await load()).decisionRequired?.openAt).not.toBe(reportAt);
  expect(await platform.admin.call('DELETE', item)).toMatchObject({
    status: 409,
    body: {
      dependents: containsRow({ kind: 'report_decision', openAt: report.slice(4) + '?version=2' }),
    },
  });
  expect((await platform.admin.call('POST', item + '/archive')).status).toBe(201);
  expect((await load()).runs).toHaveLength(0);
  expect((await load()).decisionRequired).toBeNull();
  expect((await platform.admin.call('POST', item + '/restore')).status).toBe(201);
  const historyOfDecisions = ['more_evidence', 'drop', 'keep'].map((decision) => ({
    decision,
    number: 2,
    reason: 'Costs changed',
    name: textValue,
    at: textValue,
  }));
  expect(await get(report + '/versions/2')).toMatchObject({ decisions: historyOfDecisions });
  expect(await get(report + '/versions/1')).toMatchObject({ decisions: [] });
  expect(await get(address + '/export?format=json')).toMatchObject({
    decisions: historyOfDecisions,
  });
});
