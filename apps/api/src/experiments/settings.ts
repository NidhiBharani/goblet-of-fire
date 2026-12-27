import { z } from 'zod';
import { emptyPlan, planSchema, type Plan, type SpendingCap } from './plan.js';

/**
 * Where the value of a setting comes from, the furthest from the experiment first. A project's own
 * defaults will be one more, after the platform's.
 */
const sourceSchema = z.enum(['platform default', 'baseline config', 'this experiment']);

/** A setting as it stands, and as a reset would leave it: at the value of the level above. */
const settingSchema = <T extends z.ZodType>(value: T) =>
  z.object({
    value,
    source: sourceSchema,
    reset: z.object({ value, source: sourceSchema }),
  });

const { shape: execution } = planSchema.shape.execution.unwrap();
const { shape: analysis } = planSchema.shape.analysis.unwrap();

const settingsSchema = z.object({
  /** The task versions, in the order of the project's tasks. */
  tasksUsed: settingSchema(z.array(z.string())),
  trialsPerMainTask: settingSchema(z.number()),
  trialsPerOtherTask: settingSchema(z.number()),
  concurrentTrials: settingSchema(execution.concurrentTrials.unwrap()),
  spendingCap: settingSchema(execution.spendingCap.unwrap()),
  confidenceLevel: settingSchema(analysis.confidenceLevel.unwrap()),
  minimumDifference: settingSchema(analysis.minimumDifference.unwrap()),
  maximumUnscored: settingSchema(analysis.maximumUnscored.unwrap()),
  groupBy: settingSchema(analysis.groupBy.unwrap()),
});
type Settings = z.infer<typeof settingsSchema>;
export type SettingName = keyof Settings;

/** How a plan is set: a part of the review of a plan. */
export const settingsReviewSchema = z.object({
  settings: settingsSchema,
  /** Every setting that differs from its default, in words. */
  overrides: z.array(
    z.object({
      setting: settingsSchema.keyof(),
      name: z.string(),
      value: z.string(),
      default: z.string(),
    }),
  ),
  /** What a reader has to know: each setting that is looser than its default. */
  limitations: z.array(z.string()),
});
export type SettingsReview = z.infer<typeof settingsReviewSchema>;

/** A task that a plan can use: at the version the plan names, or else at its newest. */
export interface PlannableTask {
  versionId: string;
  agent: { id: string };
}

interface Definition<Value> {
  name: string;
  read: (plan: Plan, tasks: PlannableTask[]) => Value;
  /** Puts back the value of the level above. */
  reset: (plan: Plan, tasks: PlannableTask[]) => Plan;
  /** The value in words, beside the value of the level above. */
  say: (value: Value, above: Value) => string;
}

export const groupingNames: Record<Plan['analysis']['groupBy'], string> = {
  agent: 'Agent',
  grader: 'Grader',
  measure: 'What a task measures',
  off: 'Off',
};

/** A number in words. On a page, a field that is being filled in can be empty. */
const amount = (value: number, unit = '') =>
  Number.isFinite(value) ? `${value.toLocaleString('en')}${unit}` : 'No number';
const percent = (value: number) => amount(value, '%');
const points = (value: number | null) =>
  value === null ? 'None' : amount(value, value === 1 ? ' point' : ' points');

function trialsPer(kind: keyof Plan['trialsPerTask'], name: string): Definition<number> {
  return {
    name,
    read: ({ trialsPerTask }) => trialsPerTask[kind],
    reset: (plan) => ({
      ...plan,
      trialsPerTask: { ...plan.trialsPerTask, [kind]: emptyPlan.trialsPerTask[kind] },
    }),
    say: (value) => amount(value),
  };
}

function ofAnalysis<Key extends keyof Plan['analysis']>(
  key: Key,
  name: string,
  say: (value: Plan['analysis'][Key]) => string,
): Definition<Plan['analysis'][Key]> {
  return {
    name,
    read: ({ analysis }) => analysis[key],
    reset: (plan) => ({ ...plan, analysis: { ...plan.analysis, [key]: emptyPlan.analysis[key] } }),
    say,
  };
}

/** What can be set for one experiment. Every setting is a part of the plan. */
const definitions: { [Name in SettingName]: Definition<Settings[Name]['value']> } = {
  tasksUsed: {
    name: 'Tasks used',
    read: (plan, tasks) => {
      const used = new Set(plan.tasks.map(({ taskVersionId }) => taskVersionId));
      return tasks.map(({ versionId }) => versionId).filter((id) => used.has(id));
    },
    reset: (plan, tasks) =>
      withTasks(
        plan,
        tasks.filter(({ agent }) => plan.agentIds.includes(agent.id)),
      ),
    say: (used, all) =>
      used.length === all.length
        ? `All ${String(all.length)}`
        : `${String(used.length)} of ${String(all.length)}`,
  },
  trialsPerMainTask: trialsPer('main', 'Trials per main task'),
  trialsPerOtherTask: trialsPer('other', 'Trials per other task'),
  concurrentTrials: {
    name: 'Concurrent trials',
    read: ({ execution }) => execution.concurrentTrials,
    reset: (plan) => ({
      ...plan,
      execution: { ...plan.execution, concurrentTrials: emptyPlan.execution.concurrentTrials },
    }),
    say: (value) => amount(value),
  },
  spendingCap: {
    name: 'Spending cap',
    read: ({ execution }) => execution.spendingCap,
    reset: (plan) => ({ ...plan, execution: { ...plan.execution, spendingCap: null } }),
    say: (value) => (value === null ? 'None' : sayCap(value)),
  },
  confidenceLevel: ofAnalysis('confidenceLevel', 'Confidence level', percent),
  minimumDifference: ofAnalysis('minimumDifference', 'Minimum difference', points),
  maximumUnscored: ofAnalysis('maximumUnscored', 'Maximum unscored trials', percent),
  groupBy: ofAnalysis('groupBy', 'Group results by', (value) => groupingNames[value]),
};

/** A spending cap in words. */
export function sayCap({ unit, amount: most }: SpendingCap): string {
  return unit === 'usd' ? sayUsd(most) : amount(most, ' tokens');
}

/** Dollars, with as many decimals as a small sum needs to be told from zero. */
export function sayUsd(value: number): string {
  if (!Number.isFinite(value)) return 'No number';
  const digits = value === 0 || value >= 0.01 ? 2 : 6;
  return `$${value.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}

export function nameOfSetting(name: SettingName): string {
  return definitions[name].name;
}

/** The plan with these tasks and no others. A task that was a main task already stays one. */
export function withTasks(plan: Plan, tasks: { versionId: string }[]): Plan {
  const main = new Map(plan.tasks.map((task) => [task.taskVersionId, task.main]));
  return {
    ...plan,
    tasks: tasks.map(({ versionId }) => ({
      taskVersionId: versionId,
      main: main.get(versionId) ?? false,
    })),
  };
}

/** Says how a plan is set, from the plan and the tasks it can use. */
export function reviewSettings(plan: Plan, tasks: PlannableTask[]): SettingsReview {
  const overrides: SettingsReview['overrides'] = [];

  function review<Name extends SettingName>(setting: Name) {
    const { name, read, reset, say } = definitions[setting];
    const value = read(plan, tasks);
    const above = read(reset(plan, tasks), tasks);
    const isOwn = JSON.stringify(value) !== JSON.stringify(above);
    if (isOwn) {
      overrides.push({ setting, name, value: say(value, above), default: say(above, above) });
    }
    return {
      value,
      source: isOwn ? ('this experiment' as const) : ('platform default' as const),
      reset: { value: above, source: 'platform default' as const },
    };
  }

  const settings = {
    tasksUsed: review('tasksUsed'),
    trialsPerMainTask: review('trialsPerMainTask'),
    trialsPerOtherTask: review('trialsPerOtherTask'),
    concurrentTrials: review('concurrentTrials'),
    spendingCap: review('spendingCap'),
    confidenceLevel: review('confidenceLevel'),
    minimumDifference: review('minimumDifference'),
    maximumUnscored: review('maximumUnscored'),
    groupBy: review('groupBy'),
  };
  return { settings, overrides, limitations: limitationsOf(plan.analysis) };
}

function limitationsOf({ confidenceLevel, maximumUnscored }: Plan['analysis']): string[] {
  const { analysis } = emptyPlan;
  const limitations: string[] = [];
  if (confidenceLevel < analysis.confidenceLevel) {
    limitations.push(
      `The confidence level is ${percent(confidenceLevel)}, lower than the default of ${percent(analysis.confidenceLevel)}, so luck is more likely to look like a result.`,
    );
  }
  if (maximumUnscored > analysis.maximumUnscored) {
    limitations.push(
      `Up to ${percent(maximumUnscored)} of the trials of a config may be unscored, more than the default of ${percent(analysis.maximumUnscored)}, and the missing trials may not be random.`,
    );
  }
  return limitations;
}

/** The plan with every setting at the value of the level above, or only the settings named. */
export function resetSettings(
  plan: Plan,
  tasks: PlannableTask[],
  names: SettingName[] = settingsSchema.keyof().options,
): Plan {
  return names.reduce((reset, name) => definitions[name].reset(reset, tasks), plan);
}
