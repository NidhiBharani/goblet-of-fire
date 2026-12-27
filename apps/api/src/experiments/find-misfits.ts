import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import { reasonOverLimit } from '../experiment-limits/over-limit.js';
import { tidyAddress } from '../experiment-limits/tidy-address.js';
import type { TaskVersionSummary } from '../tasks/task.schema.js';
import { reasonTooWide } from '../tasks/widest-policy.js';

/** A part of a plan that the admin's limits or the platform's widest network policy do not allow. */
export interface Misfit {
  /** The config version or the task version. */
  versionId: string;
  text: string;
}

/**
 * What the limits in force do not allow, of what a plan names or could name. A version never changes
 * but a limit does, so a part that was fine once may no longer be.
 */
export function findMisfits(
  { configVersions, tasks }: { configVersions: ConfigVersionAnswer[]; tasks: TaskVersionSummary[] },
  limits: LimitsInForce,
): Misfit[] {
  const allowed = new Set(limits.limits.addresses.map(tidyAddress));
  return [
    ...configVersions.flatMap(({ versionId, name, number, settings }) => {
      const reason = reasonOverLimit(limits, 'tokensPerTrial', settings.tokenBudget);
      if (reason === undefined) return [];
      return [
        { versionId, text: `${name}, version ${String(number)}, is over a limit. ${reason}` },
      ];
    }),
    ...tasks.flatMap(({ versionId, name, networkPolicy, allowedDomains }) => {
      const tooWide = reasonTooWide(networkPolicy, limits.widestNetworkPolicy);
      if (tooWide !== undefined) return [{ versionId, text: `${name} ${tooWide}` }];
      return allowedDomains
        .filter((domain) => !allowed.has(tidyAddress(domain)))
        .map((domain) => ({
          versionId,
          text: `${name} needs ${domain}, which is not on the admin's list of outside addresses`,
        }));
    }),
  ];
}
