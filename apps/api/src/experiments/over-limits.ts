import { z } from 'zod';
import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import { reasonNotListed, reasonOverLimit } from '../experiment-limits/over-limit.js';
import type { Execution, Plan } from './plan.js';

/** Each setting that is held to a limit in numbers, with that limit. */
export const held = [
  ['timeLimitMinutes', 'minutesPerTrial'],
  ['concurrentTrials', 'concurrentTrials'],
  ['processors', 'processors'],
  ['memoryGb', 'memoryGb'],
  ['diskGb', 'diskGb'],
] as const;

export const overLimitSchema = z.object({
  /** The setting that is over, or null when it is the token budget of a config. */
  setting: z.enum([...held.map(([setting]) => setting), 'addresses']).nullable(),
  /** The value, the limit and who set it. */
  text: z.string(),
});

/** A value of a plan that is over an experiment limit. */
export type OverLimit = z.infer<typeof overLimitSchema>;

/** Every value of a plan that is over a limit. The versions may be more than those the plan names. */
export function findOverLimits(
  { baselineId, compared, execution }: Plan,
  configVersions: ConfigVersionAnswer[],
  limits: LimitsInForce,
  before?: Execution,
): OverLimit[] {
  const planned = new Set([baselineId, ...compared.map(({ configVersionId }) => configVersionId)]);
  return [
    ...executionOverLimits(execution, limits, before),
    ...configVersions
      .filter(({ versionId }) => planned.has(versionId))
      .flatMap(({ name, number, settings }): OverLimit[] => {
        const reason = reasonOverLimit(limits, 'tokensPerTrial', settings.tokenBudget);
        if (reason === undefined) return [];
        return [{ setting: null, text: `${name}, version ${String(number)}. ${reason}` }];
      }),
  ];
}

/** Those of the execution settings alone. */
function executionOverLimits(
  execution: Execution,
  limits: LimitsInForce,
  before?: Execution,
): OverLimit[] {
  const over = (setting: OverLimit['setting'], text: string | undefined): OverLimit[] =>
    text === undefined ? [] : [{ setting, text }];
  return [
    ...held
      .filter(([setting]) => execution[setting] !== before?.[setting])
      .flatMap(([setting, limit]) =>
        over(setting, reasonOverLimit(limits, limit, execution[setting])),
      ),
    ...execution.addresses
      .filter((address) => !before?.addresses.includes(address))
      .flatMap((address) => over('addresses', reasonNotListed(limits, address))),
  ];
}
