import { registryPrices } from './registry-prices.js';
import { planJudge } from '../judge/plan-judge.js';
import { sameRealModel } from '../models/versions.js';
import { checkConfig, explainRefusal } from '../capabilities/check-config.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { RepeatPreview } from './experiment.schema.js';
import { repeatMatrix } from './matrix.js';
import { estimatePlan } from './estimate.js';
import { findOverLimits, held } from './over-limits.js';
import type { Plan } from './plan.js';
import { isObstacle, reviewPlan, type PlanParts } from './review-plan.js';
import { readTrialAverages } from './trial-averages.js';

/** A repeat can narrow trial terms, but never replace a version or relax a task's requirements. */
export async function previewRepeat(
  database: Prisma.TransactionClient,
  source: { id: string; projectId: string; name: string; repeatTokenLimit: number | null },
  original: Plan,
  parts: PlanParts,
) {
  if (!parts.limits) throw new Error('A repeat needs the current limits');
  const { limits } = parts.limits;
  const checks: RepeatPreview['checks'] = [];
  const blockers: string[] = [];
  const { required, judge } = await planJudge(database, original);
  if (required) {
    const first = await database.scoreVersion.findUnique({
      where: { experimentId_number: { experimentId: source.id, number: 1 } },
    });
    const matched = !!(
      judge?.eligible &&
      judge.realModel &&
      first?.realModel &&
      sameRealModel(first.realModel, judge.realModel)
    );
    checks.push({ part: 'Judge', name: first?.realModel ?? 'Original judge', matched });
    if (!matched) blockers.push('The original judge must be available and calibrated.');
  }
  const ids = new Set([
    original.baselineId,
    ...original.compared.map((one) => one.configVersionId),
  ]);
  const selected = parts.configVersions.filter((one) => ids.has(one.versionId));
  if (selected.length !== ids.size) blockers.push('A config version is missing.');
  for (const config of selected) {
    const installed = parts.harnessBuilds.some((build) => build.id === config.harnessBuildId);
    const present = parts.modelEntries.some(
      (model) => model.id === config.modelEntryId && model.state === 'approved',
    );
    const build = config.harness.name + ' ' + config.harness.version;
    checks.push(
      { part: 'Harness build', name: build, matched: installed },
      { part: 'Model entry', name: config.model, matched: present },
    );
    // reviewPlan reports unavailable builds and models once, with the remedy.
    if (installed && present && !original.matrix) {
      const reasons = await checkConfig(database, config);
      blockers.push(...reasons.map((reason) => config.name + ' — ' + explainRefusal(reason)));
    }
  }
  for (const { taskVersionId } of original.tasks) {
    const task = parts.tasks.find((one) => one.versionId === taskVersionId);
    checks.push({
      part: 'Task version',
      name: task ? task.name + ' v' + String(task.number) : taskVersionId,
      matched: !!task,
    });
    if (!task) blockers.push('Missing task version ' + taskVersionId);
  }
  const atMost = (max: number | null) =>
    selected.map((config) => ({
      ...config,
      settings: {
        ...config.settings,
        tokenBudget: Math.min(config.settings.tokenBudget, max ?? Infinity),
      },
    }));
  const over = findOverLimits(original, atMost(source.repeatTokenLimit), parts.limits);
  const tokenLimit = over.some((one) => one.setting === null)
    ? limits.tokensPerTrial
    : source.repeatTokenLimit;
  const execution = {
    ...original.execution,
    addresses: original.execution.addresses.filter((address) => limits.addresses.includes(address)),
  };
  for (const [setting, limit] of held)
    execution[setting] = Math.min(execution[setting], limits[limit]);
  // Keep agreed prices on repeats and fill missing pins from the registry.
  const prices = await registryPrices(
    database,
    {},
    selected.flatMap((v) => v.modelEntryVersionId ?? []),
  );
  const plan = { ...original, execution, prices: { ...prices, ...original.prices } };
  const warnings = new Set<string>();
  if (plan.matrix) {
    blockers.push(...(await repeatMatrix(database, source.projectId, plan.matrix, tokenLimit)));
    const changed = new Set<string>();
    for (const { selected, resolved } of plan.matrix.cells) {
      if (!selected || !resolved?.modelWarning) continue;
      warnings.add(resolved.modelWarning);
      changed.add(resolved.model);
    }
    for (const check of checks)
      if (check.part === 'Model entry' && changed.has(check.name)) check.matched = false;
  }
  checks.push(
    {
      part: 'Settings',
      name: 'Experiment limits',
      matched: !over.some((one) => one.setting !== 'addresses'),
    },
    {
      part: 'Outside addresses',
      name: original.execution.addresses.join(', ') || 'None',
      matched: !over.some((one) => one.setting === 'addresses'),
    },
  );
  const changes = over.map(
    ({ setting, text }) =>
      text + (setting === 'addresses' ? '. Remove this address.' : '. Reduce to this limit.'),
  );
  const adjusted = { ...parts, configVersions: atMost(tokenLimit) };
  blockers.push(
    ...reviewPlan(plan, adjusted)
      .readiness.filter(isObstacle)
      .map((one) => one.text),
  );
  const estimate = estimatePlan(
    plan,
    selected,
    await readTrialAverages(database, source.projectId, plan),
    adjusted,
  );
  const preview: RepeatPreview = {
    name: source.name,
    checks,
    plan,
    estimate,
    changes,
    warnings: [...warnings],
    blockers,
    tokenLimit,
  };
  return { preview, adjusted };
}
