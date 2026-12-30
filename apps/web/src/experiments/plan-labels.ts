import type { ConfigVersionAnswer } from '@goblet/api/config';
import type { Plan } from '@goblet/api/plan';
import type { PlannedComparison } from '@goblet/api/plan-review';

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

/** What is said of the configs of a plan in the order of the plan, the baseline first. */
export function inPlanOrder<T>(rows: T[], labels: PlanLabels, idOf: (row: T) => string): T[] {
  return rows.toSorted((a, b) => labels.place(idOf(a)) - labels.place(idOf(b)));
}

/** The configs of a plan, the baseline first, each with its content and what it changes in the baseline. */
export function configsOf(
  plan: Plan,
  versions: ConfigVersionAnswer[],
  comparisons: PlannedComparison[],
) {
  const { baselineId, compared } = plan;
  const labels = labelPlan(plan);
  const byId = new Map(versions.map((v) => [v.versionId, v]));
  const changes = new Map(
    comparisons.filter((c) => c.referenceId === baselineId).map((c) => [c.configVersionId, c]),
  );
  return [...(baselineId ? [baselineId] : []), ...compared.map((c) => c.configVersionId)].map(
    (id) => ({
      id,
      label: labels.name(id),
      version: byId.get(id),
      comparison: changes.get(id),
    }),
  );
}
