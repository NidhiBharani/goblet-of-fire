import type { Plan } from '@goblet/api/plan';

/** The configs of a plan as a page names and colours them. Place 0 is the baseline. */
export interface PlanLabels {
  name: (configVersionId: string) => string;
  /** The name within a sentence. */
  inSentence: (configVersionId: string) => string;
  /** Its place in the plan, which decides its colour in every chart. */
  place: (configVersionId: string) => number;
}

export function labelPlan(plan: Plan): PlanLabels {
  const name = (id: string) =>
    id === plan.baselineId
      ? 'Baseline'
      : plan.compared.find((one) => one.configVersionId === id)?.label || 'Compared config';
  return {
    name,
    inSentence: (id) => (id === plan.baselineId ? 'the baseline' : name(id)),
    place: (id) =>
      id === plan.baselineId
        ? 0
        : 1 + plan.compared.findIndex(({ configVersionId }) => configVersionId === id),
  };
}
