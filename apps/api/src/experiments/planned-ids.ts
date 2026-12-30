import type { Plan } from './plan.js';

/** The config versions of a plan, the baseline first. */
export function plannedIds({ baselineId, compared }: Plan): string[] {
  return [...(baselineId ? [baselineId] : []), ...compared.map((c) => c.configVersionId)];
}
