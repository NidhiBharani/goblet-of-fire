import { rubricCalls } from './estimate.js';
import { z } from 'zod';
import { configParts, differencesBetween, findingFor } from '../configs/config-difference.js';
import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import { opens } from '../experiment-limits/tidy-address.js';
import type { TaskVersionSummary } from '../tasks/task.schema.js';
import { reasonTooWide } from '../tasks/widest-policy.js';
import { findOverLimits, overLimitSchema } from './over-limits.js';
import { MAIN_TASKS_FOR_A_VERDICT, type Plan } from './plan.js';
import {
  unavailableConfig,
  offerPresets,
  presetOfferSchema,
  presetsNotHeld,
  type PresetParts,
} from './presets.js';
import {
  reviewSettings,
  settingsReviewSchema,
  type PlannableTask,
  type SettingsBasis,
} from './settings.js';

export const comparisonSchema = z.object({
  configVersionId: z.string(),
  /** Only one difference lets a result be put down to its cause. */
  finding: z.enum(['matches', 'one difference', 'several differences']),
  /** What the config changes from the baseline. */
  differences: z.array(z.enum(configParts)),
  heldConstant: z.array(z.enum(configParts)),
  warning: z.string().nullable(),
});
export type PlannedComparison = z.infer<typeof comparisonSchema>;

export const readinessSchema = z.object({
  /** What is missing or blocked keeps an experiment from starting. */
  state: z.enum(['ready', 'missing', 'blocked', 'warning']),
  text: z.string(),
});
export type ReadinessItem = z.infer<typeof readinessSchema>;

export function isObstacle({ state }: ReadinessItem): boolean {
  return state === 'missing' || state === 'blocked';
}

export const planReviewSchema = settingsReviewSchema.extend({
  /** Every preset, with what pressing it would do. */
  presets: z.array(presetOfferSchema),
  /** The baseline and the compared configs. */
  configCount: z.number(),
  mainTaskCount: z.number(),
  /** Only these agents have enough main tasks to plan their own verdict. */
  eligibleAgentIds: z.array(z.string()),
  otherTaskCount: z.number(),
  /** Tasks x configs x trials, with main and other tasks each at their own number of trials. */
  trialCount: z.number(),
  /** In the order of the plan. Empty without a baseline. */
  comparisons: z.array(comparisonSchema),
  /** Each value that is over an experiment limit. Empty once the plan is locked. */
  overLimits: z.array(overLimitSchema),
  readiness: z.array(readinessSchema),
  configProblems: z.record(z.string(), z.string().array()).default({}),
  ready: z.boolean(),
});
export type PlanReview = z.infer<typeof planReviewSchema>;

/** What a plan's ids stand for, and all else in the project that a preset can pick. */
export interface PlanParts extends PresetParts, SettingsBasis {
  defaultJudgeId?: string | null | undefined;
  configProblems?: Record<string, string[]>;
  agents: { id: string; name: string }[];
  /** Each at the version the plan names, or else at its newest. */
  tasks: TaskVersionSummary[];
  /** The experiment limits in force, or null for a locked plan: a new limit never touches one. */
  limits: LimitsInForce | null;
}

/**
 * Works out what a plan comes to: its size, what each config changes, how it is set and what it
 * still lacks. The API and the experiment's pages both use it, so an unsaved plan reads as it will
 * once it is saved.
 */
export function reviewPlan(plan: Plan, parts: PlanParts): PlanReview {
  const configCount = plan.compared.length + (plan.baselineId === null ? 0 : 1);
  const mainTaskCount = plan.tasks.filter(({ main }) => main).length;
  const otherTaskCount = plan.tasks.length - mainTaskCount;
  const { main, other } = plan.trialsPerTask;
  const comparisons = comparePlanned(plan, parts.configVersions);
  const overLimits = parts.limits ? findOverLimits(plan, parts.configVersions, parts.limits) : [];
  const readiness = [
    ...checkReadiness(plan, parts, mainTaskCount),
    ...checkNetwork(plan, parts),
    ...overLimits.map(({ text }) => ({ state: 'blocked' as const, text })),
    ...presetsNotHeld(
      plan.presets,
      comparisons.map(({ differences }) => differences),
    ).map((text) => ({ state: 'warning' as const, text })),
  ];
  return {
    ...reviewSettings(plan, parts),
    presets: offerPresets(plan, parts),
    configCount,
    configProblems: parts.configProblems ?? {},
    mainTaskCount,
    eligibleAgentIds: eligibleAgents(plan, parts.tasks),
    otherTaskCount,
    trialCount: configCount * (mainTaskCount * main + otherTaskCount * other),
    comparisons,
    overLimits,
    readiness,
    ready: !readiness.some(isObstacle),
  };
}

export function eligibleAgents(
  plan: Plan,
  tasks: Pick<PlannableTask, 'versionId' | 'agent'>[],
): string[] {
  const main = new Set(plan.tasks.filter((task) => task.main).map((task) => task.taskVersionId));
  const counts = new Map<string, number>();
  for (const { versionId, agent } of tasks) {
    if (agent && main.has(versionId)) counts.set(agent.id, (counts.get(agent.id) ?? 0) + 1);
  }
  return plan.agentIds.filter((id) => (counts.get(id) ?? 0) >= MAIN_TASKS_FOR_A_VERDICT);
}

function comparePlanned(plan: Plan, versions: ConfigVersionAnswer[]): PlannedComparison[] {
  const byId = new Map(versions.map((version) => [version.versionId, version]));
  const baseline = byId.get(plan.baselineId ?? '');
  if (!baseline) return [];
  return plan.compared.flatMap(({ configVersionId }) => {
    const version = byId.get(configVersionId);
    return version ? [describeComparison(baseline, version)] : [];
  });
}

export function describeComparison(
  baseline: ConfigVersionAnswer,
  version: ConfigVersionAnswer,
): PlannedComparison {
  const differences = differencesBetween(baseline, version);
  // Builds of different harnesses cannot have been held constant.
  const heldConstant = configParts.filter(
    (part) =>
      !differences.includes(part) &&
      !(part === 'harnessVersion' && differences.includes('harness')),
  );
  return {
    configVersionId: version.versionId,
    finding: findingFor(differences),
    differences,
    heldConstant,
    warning:
      differences.length > 1 ? 'Several things changed, so the cause cannot be isolated.' : null,
  };
}

function checkReadiness(plan: Plan, parts: PlanParts, mainTaskCount: number): ReadinessItem[] {
  const item = (met: boolean, ready: string, missing: string): ReadinessItem =>
    met ? { state: 'ready', text: ready } : { state: 'missing', text: missing };
  const planned = new Set(plan.tasks.map(({ taskVersionId }) => taskVersionId));
  const availableTasks = new Set(parts.tasks.map((t) => t.versionId));
  const withTasks = new Set(
    parts.tasks
      .filter(({ versionId }) => planned.has(versionId))
      .flatMap(({ agent }) => (agent ? [agent.id] : [])),
  );
  const withoutTasks = parts.agents.filter(
    ({ id }) => plan.agentIds.includes(id) && !withTasks.has(id),
  );
  const cap = plan.execution.spendingCap;
  const selected = new Set([plan.baselineId, ...plan.compared.map((one) => one.configVersionId)]);
  const available = new Set(parts.configVersions.map((v) => v.versionId));
  const unavailable = (name: string): ReadinessItem => ({
    state: 'blocked',
    text: name + ' is archived or deleted. Restore it or choose another config.',
  });
  const missing = plan.compared.filter((c) => !available.has(c.configVersionId));
  const unknown = parts.configVersions
    .filter((version) => selected.has(version.versionId) && !plan.prices[version.modelEntryId])
    .map((version) => version.model);
  const judgeId = plan.analysis.judgeModelEntryId ?? parts.defaultJudgeId;
  if (judgeId && rubricCalls(plan, parts) && !plan.prices[judgeId])
    unknown.push(parts.modelEntries.find((m) => m.id === judgeId)?.name ?? 'the judge');
  const models = new Intl.ListFormat('en').format([...new Set(unknown)].sort());
  return [
    item(plan.hypothesis.trim() !== '', 'Hypothesis recorded', 'No hypothesis'),
    plan.baselineId && !available.has(plan.baselineId)
      ? unavailable('The baseline')
      : item(plan.baselineId !== null, 'Baseline chosen', 'No baseline'),
    ...(missing.length
      ? missing.map((c) => unavailable('Compared config ' + c.label))
      : [
          item(
            plan.compared.length > 0,
            'Compared configs chosen',
            'No config to compare with the baseline',
          ),
        ]),
    ...(parts.limits
      ? parts.configVersions.flatMap((v) => {
          if (!selected.has(v.versionId)) return [];
          const reason = unavailableConfig(v, parts);
          return reason ? [{ state: 'blocked' as const, text: v.name + ' — ' + reason }] : [];
        })
      : []),
    ...parts.configVersions.flatMap((v) =>
      selected.has(v.versionId)
        ? (parts.configProblems?.[v.versionId] ?? []).map((reason) => ({
            state: 'blocked' as const,
            text: v.name + ' — ' + reason,
          }))
        : [],
    ),
    item(plan.tasks.length > 0, 'Tasks chosen', 'No task'),
    ...(parts.limits && plan.tasks.some((t) => !availableTasks.has(t.taskVersionId))
      ? [
          {
            state: 'blocked' as const,
            text: 'A chosen task is unavailable. Restore it or choose another task.',
          },
        ]
      : []),
    ...(parts.limits && plan.agentIds.some((id) => !parts.agents.some((a) => a.id === id))
      ? [
          {
            state: 'blocked' as const,
            text: 'A chosen agent is unavailable. Restore it or choose another agent.',
          },
        ]
      : []),
    // Each config runs the tasks of every chosen agent, so one with none is not covered.
    ...withoutTasks.map(({ name }) => item(false, '', `No task of ${name}`)),
    checkMainTasks(mainTaskCount),
    item(cap !== null, 'Spending cap set', 'Set a spending cap in dollars or tokens'),
    ...(models && cap?.unit !== 'tokens'
      ? [item(false, '', `Enter a price for ${models} or accept a cap in tokens`)]
      : []),
  ];
}

/** Names each task that needs more of the internet than the platform or the experiment gives. */
function checkNetwork(plan: Plan, { tasks, limits }: PlanParts): ReadinessItem[] {
  const planned = new Set(plan.tasks.map(({ taskVersionId }) => taskVersionId));
  return tasks
    .filter(({ versionId }) => planned.has(versionId))
    .flatMap(({ name, networkPolicy, allowedDomains }): ReadinessItem[] => {
      const tooWide = limits && reasonTooWide(networkPolicy, limits.widestNetworkPolicy);
      if (tooWide) return [{ state: 'blocked', text: `${name} ${tooWide}` }];
      // Internet requires all public destinations. An experiment can grant only listed domains.
      if (limits && networkPolicy === 'internet') {
        return [
          {
            state: 'blocked',
            text: `${name} needs Internet, which exceeds the list of outside addresses`,
          },
        ];
      }
      const lacking = allowedDomains.filter((domain) => !opens(plan.execution, domain));
      if (lacking.length === 0) return [];
      const are = lacking.length === 1 ? 'is' : 'are';
      const text = `${name} needs ${lacking.join(', ')}, which ${are} not in the outside addresses`;
      return [{ state: 'missing', text }];
    });
}

function checkMainTasks(count: number): ReadinessItem {
  if (count === 0) return { state: 'missing', text: 'No main task' };
  const counted = `${String(count)} main ${count === 1 ? 'task' : 'tasks'}`;
  if (count >= MAIN_TASKS_FOR_A_VERDICT) return { state: 'ready', text: counted };
  return {
    state: 'warning',
    text: `${counted}. There will be no verdict with fewer than ${String(MAIN_TASKS_FOR_A_VERDICT)}`,
  };
}
