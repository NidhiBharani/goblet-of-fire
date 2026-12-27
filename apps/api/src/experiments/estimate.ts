import { z } from 'zod';
import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import type { Plan } from './plan.js';

/** The storyboard's 60k tokens per trial and 640 trials in 190 minutes at four at once. */
export const DEFAULT_TRIAL_AVERAGES = {
  inputTokens: 50_000,
  outputTokens: 10_000,
  seconds: 71.25,
};

export const averagesSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  seconds: z.number(),
});
export type TrialAverages = z.infer<typeof averagesSchema>;

const figures = {
  costUsd: z.number().nullable(),
  tokens: z.number(),
  seconds: z.number(),
};

export const estimateSchema = z.object({
  configs: z.array(
    z.object({
      configVersionId: z.string(),
      modelEntryId: z.string(),
      trials: z.number(),
      averages: averagesSchema,
      source: z.enum(['platform default', 'earlier trials']),
      formula: z.string(),
      ...figures,
    }),
  ),
  costFormula: z.string(),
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

/** The same calculation for an unsaved change, a saved draft and the lock. */
export function estimatePlan(
  plan: Plan,
  versions: Pick<ConfigVersionAnswer, 'versionId' | 'modelEntryId'>[],
  earlier: Record<string, TrialAverages> = {},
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
    const { modelEntryId } = version;
    const price = plan.prices[modelEntryId];
    const averages = earlier[configVersionId] ?? DEFAULT_TRIAL_AVERAGES;
    const { inputTokens, outputTokens, seconds } = averages;
    const tokens = trials * (inputTokens + outputTokens);
    const costUsd = price
      ? (trials *
          (inputTokens * price.inputUsdPerMillion + outputTokens * price.outputUsdPerMillion)) /
        1_000_000
      : null;
    const dollars = (value?: number) => (value === undefined ? 'unknown' : '$' + String(value));
    const input = `${String(inputTokens)} × ${dollars(price?.inputUsdPerMillion)}`;
    const output = `${String(outputTokens)} × ${dollars(price?.outputUsdPerMillion)}`;
    configs.push({
      configVersionId,
      modelEntryId,
      trials,
      averages,
      source: earlier[configVersionId] ? 'earlier trials' : 'platform default',
      formula: `${count} × (${input} + ${output}) / 1000000`,
      costUsd,
      tokens,
      seconds: trials * seconds,
    });
  }
  const { concurrentTrials } = plan.execution;
  const time = configs
    .map(({ averages }) => `${String(trials)} × ${String(averages.seconds)}`)
    .join(' + ');
  return {
    configs,
    costFormula: configs
      .map(({ costUsd }) => (costUsd === null ? 'unknown' : '$' + String(costUsd)))
      .join(' + '),
    timeFormula: `(${time || '0'}) / ${String(concurrentTrials)}`,
    costUsd: configs.reduce<number | null>(
      (sum, { costUsd }) => (sum === null || costUsd === null ? null : sum + costUsd),
      0,
    ),
    tokens: configs.reduce((sum, config) => sum + config.tokens, 0),
    seconds: configs.reduce((sum, config) => sum + config.seconds, 0) / concurrentTrials,
  };
}
