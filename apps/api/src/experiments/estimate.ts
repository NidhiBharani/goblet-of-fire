import { z } from 'zod';
import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import type { Plan, Price } from './plan.js';

/** The storyboard's 60k tokens per trial and 640 trials in 190 minutes at four at once. */
export const DEFAULT_TRIAL_AVERAGES = {
  inputTokens: 50_000,
  outputTokens: 10_000,
  seconds: 71.25,
};

export const averagesSchema = z.object({
  inputTokens: z.number(),
  cachedInputTokens: z.number().optional(),
  outputTokens: z.number(),
  seconds: z.number(),
});
export type TrialAverages = z.infer<typeof averagesSchema>;

const figures = {
  costUsd: z.number().nullable(),
  tokens: z.number(),
  seconds: z.number(),
};

export interface EstimateBasis {
  tasks: { versionId: string; hasRubric?: boolean; rubricCount?: number | undefined }[];
  defaultJudgeId?: string | null | undefined;
  limits?: { workerLimit?: number | undefined } | null;
}
export function judgeAllowance(calls: number, price?: Price) {
  const inputTokens = 1000 * calls,
    outputTokens = 500 * calls;
  const costUsd = !calls
    ? 0
    : price
      ? (inputTokens * price.inputUsdPerMillion + outputTokens * price.outputUsdPerMillion) /
        1_000_000
      : null;
  return { calls, inputTokens, outputTokens, costUsd };
}
export function rubricCalls(plan: Plan, basis: EstimateBasis) {
  if (plan.oracle) return 0;
  const counts = new Map(
    basis.tasks.map((t) => [t.versionId, t.rubricCount ?? Number(!!t.hasRubric)]),
  );
  const perConfig = plan.tasks.reduce(
    (n, t) =>
      n + (counts.get(t.taskVersionId) ?? 0) * plan.trialsPerTask[t.main ? 'main' : 'other'],
    0,
  );
  return perConfig * (plan.compared.length + Number(!!plan.baselineId));
}
export const estimateSchema = z.object({
  judge: z
    .object({
      calls: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      costUsd: z.number().nullable(),
      modelEntryId: z.string().nullable(),
    })
    .optional(),
  configs: z.array(
    z.object({
      configVersionId: z.string(),
      modelEntryId: z.string(),
      modelEntryVersionId: z.string().optional(),
      trials: z.number(),
      averages: averagesSchema,
      source: z.enum(['platform default', 'earlier trials']),
      formula: z.string(),
      ...figures,
    }),
  ),
  costFormula: z.string(),
  effectiveConcurrency: z.number().optional(),
  timeFormula: z.string(),
  ...figures,
});
export type Estimate = z.infer<typeof estimateSchema>;

// A partial total would make an archived config look free.
export function draftEstimate(...args: Parameters<typeof estimatePlan>): Estimate | null {
  const [plan] = args;
  const estimate = estimatePlan(...args);
  const selected = plan.compared.length + (plan.baselineId ? 1 : 0);
  return estimate.configs.length === selected ? estimate : null;
}

type ModelPin = Pick<ConfigVersionAnswer, 'modelEntryId' | 'modelEntryVersionId'>;

/** A manual pin price overrides a shared manual rate, then the exact catalog version applies. */
export function priceFor(prices: Plan['prices'], { modelEntryId, modelEntryVersionId }: ModelPin) {
  const shared = prices[modelEntryId];
  if (!modelEntryVersionId) return shared;
  const pin = prices[modelEntryVersionId];
  return pin && !pin.catalog ? pin : shared && !shared.catalog ? shared : pin;
}

/** The same calculation for an unsaved change, a saved draft and the lock. */
export function estimatePlan(
  plan: Plan,
  versions: (ModelPin & { versionId: string })[],
  earlier: Record<string, TrialAverages> = {},
  basis: EstimateBasis = { tasks: [] },
): Estimate {
  const { main, other } = plan.trialsPerTask;
  const mains = plan.tasks.filter((task) => task.main).length;
  const others = plan.tasks.length - mains;
  const trials = mains * main + others * other;
  const count = `(${String(mains)} × ${String(main)} + ${String(others)} × ${String(other)})`;
  const byId = new Map(versions.map((version) => [version.versionId, version]));
  const ids = [plan.baselineId, ...plan.compared.map((one) => one.configVersionId)];
  const configs: Estimate['configs'] = [];
  for (const configVersionId of ids) {
    if (!configVersionId) continue;
    const version = byId.get(configVersionId);
    if (!version) continue;
    const { modelEntryId, modelEntryVersionId } = version;
    const price = priceFor(plan.prices, version);
    const averages: TrialAverages = earlier[configVersionId] ?? DEFAULT_TRIAL_AVERAGES;
    const { inputTokens, outputTokens, seconds } = averages;
    const cached = price?.cachedInputUsdPerMillion == null ? 0 : (averages.cachedInputTokens ?? 0);
    const tokens = trials * (inputTokens + outputTokens);
    const costUsd = price
      ? (trials *
          ((inputTokens - cached) * price.inputUsdPerMillion +
            cached * (price.cachedInputUsdPerMillion ?? 0) +
            outputTokens * price.outputUsdPerMillion)) /
        1_000_000
      : null;
    const dollars = (value?: number) => (value === undefined ? 'unknown' : '$' + String(value));
    const input =
      `${String(inputTokens - cached)} × ${dollars(price?.inputUsdPerMillion)}` +
      (cached ? ` + ${String(cached)} × ${dollars(price?.cachedInputUsdPerMillion)}` : '');
    const output = `${String(outputTokens)} × ${dollars(price?.outputUsdPerMillion)}`;
    configs.push({
      configVersionId,
      modelEntryId,
      ...(modelEntryVersionId && { modelEntryVersionId }),
      trials,
      averages,
      source: earlier[configVersionId] ? 'earlier trials' : 'platform default',
      formula: `${count} × (${input} + ${output}) / 1000000`,
      costUsd,
      tokens,
      seconds: trials * seconds,
    });
  }
  const calls = rubricCalls(plan, basis);
  const modelEntryId = plan.analysis.judgeModelEntryId ?? basis.defaultJudgeId ?? null;
  const judge = {
    ...judgeAllowance(calls, modelEntryId ? plan.prices[modelEntryId] : undefined),
    modelEntryId,
  };
  const lines = calls ? [...configs, judge] : configs;
  const concurrentTrials = Math.min(
    plan.execution.concurrentTrials,
    basis.limits?.workerLimit ?? Infinity,
  );
  const time = configs
    .map(({ averages }) => `${String(trials)} × ${String(averages.seconds)}`)
    .join(' + ');
  return {
    configs,
    ...(calls ? { judge } : {}),
    costFormula: lines
      .map(({ costUsd }) => (costUsd === null ? 'unknown' : '$' + String(costUsd)))
      .join(' + '),
    ...(concurrentTrials < plan.execution.concurrentTrials
      ? { effectiveConcurrency: concurrentTrials }
      : {}),
    timeFormula: `(${time || '0'}) / ${String(concurrentTrials)}`,
    costUsd: lines.reduce<number | null>(
      (sum, { costUsd }) => (sum === null || costUsd === null ? null : sum + costUsd),
      0,
    ),
    tokens: configs.reduce(
      (sum, config) => sum + config.tokens,
      judge.inputTokens + judge.outputTokens,
    ),
    seconds: configs.reduce((sum, config) => sum + config.seconds, 0) / concurrentTrials,
  };
}
