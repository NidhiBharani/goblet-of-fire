import { z } from 'zod';
import type { Measure } from '../tasks/task.schema.js';
import { emptyPlan, planSchema, type Execution, type Plan, type SpendingCap } from './plan.js';

/**
 * Where the value of a setting comes from, the furthest from the experiment first. A project's own
 * defaults will be one more, after the platform's.
 */
const sourceSchema = z.enum(['platform default', 'project', 'baseline config', 'this experiment']);

/** A setting as it stands, and as a reset would leave it: at the value of the level above. */
const settingSchema = <T extends z.ZodType>(value: T) =>
  z.object({
    value,
    source: sourceSchema,
    reset: z.object({ value, source: sourceSchema }),
  });

const { shape: analysis } = planSchema.shape.analysis.unwrap();

const { shape: execution } = planSchema.shape.execution.unwrap();

const inspection = planSchema.shape.inspection.unwrap().shape;
const settingsSchema = z.object({
  traceDetail: settingSchema(inspection.traceDetail.unwrap()),
  retainedFiles: settingSchema(inspection.retainedFiles.unwrap()),
  suggestFailureCauses: settingSchema(z.boolean()),
  /** The task versions, in the order of the project's tasks. */
  tasksUsed: settingSchema(z.array(z.string())),
  trialsPerMainTask: settingSchema(z.number()),
  trialsPerOtherTask: settingSchema(z.number()),
  concurrentTrials: settingSchema(execution.concurrentTrials.unwrap()),
  platformFaultRetries: settingSchema(execution.platformFaultRetries.unwrap()),
  timeLimitMinutes: settingSchema(execution.timeLimitMinutes.unwrap()),
  processors: settingSchema(execution.processors.unwrap()),
  memoryGb: settingSchema(execution.memoryGb.unwrap()),
  diskGb: settingSchema(execution.diskGb.unwrap()),
  addresses: settingSchema(z.array(z.string())),
  spendingCap: settingSchema(execution.spendingCap.unwrap()),
  rubricPassMark: settingSchema(analysis.rubricPassMark.unwrap()),
  judgeModelEntryId: settingSchema(analysis.judgeModelEntryId.unwrap()),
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
  agent: { id: string } | null;
  tags: { measures: Measure };
}

/** What the settings of a plan are held against. */
export interface SettingsBasis {
  /** Every task the plan can use. */
  tasks: PlannableTask[];
  /** How trials run on this platform unless an experiment says otherwise. */
  executionDefaults: Execution;
  projectDefaults?: Pick<Plan, 'execution' | 'analysis' | 'trialsPerTask'> | null;
}

interface Definition<Value> {
  name: string;
  read: (plan: Plan, basis: SettingsBasis) => Value;
  /** Puts back the value of the level above. */
  reset: (plan: Plan, basis: SettingsBasis) => Plan;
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
const gigabytes = (value: number) => amount(value, ' GB');
const minutes = (value: number) => amount(value, value === 1 ? ' minute' : ' minutes');
const points = (value: number | null) =>
  value === null ? 'None' : amount(value, value === 1 ? ' point' : ' points');

function trialsPer(kind: keyof Plan['trialsPerTask'], name: string): Definition<number> {
  return {
    name,
    read: ({ trialsPerTask }) => trialsPerTask[kind],
    reset: (plan, { projectDefaults }) => ({
      ...plan,
      trialsPerTask: {
        ...plan.trialsPerTask,
        [kind]: (projectDefaults ?? emptyPlan).trialsPerTask[kind],
      },
    }),
    say: (value) => amount(value),
  };
}

function ofExecution<Key extends keyof Execution>(
  key: Key,
  name: string,
  say: (value: Execution[Key]) => string,
): Definition<Execution[Key]> {
  return {
    name,
    read: ({ execution }) => execution[key],
    reset: (plan, { executionDefaults }) => ({
      ...plan,
      execution: { ...plan.execution, [key]: executionDefaults[key] },
    }),
    say,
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
    reset: (plan, { projectDefaults }) => ({
      ...plan,
      analysis: { ...plan.analysis, [key]: (projectDefaults ?? emptyPlan).analysis[key] },
    }),
    say,
  };
}

function ofInspection<K extends keyof Plan['inspection']>(
  key: K,
  name: string,
): Definition<Plan['inspection'][K]> {
  return {
    name,
    read: (plan) => plan.inspection[key],
    reset: (plan) => ({
      ...plan,
      inspection: { ...plan.inspection, [key]: emptyPlan.inspection[key] },
    }),
    say: (value) =>
      typeof value === 'boolean' ? (value ? 'On' : 'Off') : value.replaceAll('_', ' '),
  };
}

/** What can be set for one experiment. Every setting is a part of the plan. */
const definitions: { [Name in SettingName]: Definition<Settings[Name]['value']> } = {
  traceDetail: ofInspection('traceDetail', 'Trace detail'),
  retainedFiles: ofInspection('retainedFiles', 'Retained files'),
  suggestFailureCauses: ofInspection('suggestFailureCauses', 'AI failure suggestions'),
  tasksUsed: {
    name: 'Tasks used',
    read: (plan, { tasks }) => {
      const used = new Set(plan.tasks.map(({ taskVersionId }) => taskVersionId));
      return tasks.map(({ versionId }) => versionId).filter((id) => used.has(id));
    },
    reset: (plan, { tasks }) =>
      withTasks(
        plan,
        tasks.filter(({ agent }) => !agent || plan.agentIds.includes(agent.id)),
      ),
    say: (used, all) =>
      used.length === all.length
        ? `All ${String(all.length)}`
        : `${String(used.length)} of ${String(all.length)}`,
  },
  trialsPerMainTask: trialsPer('main', 'Trials per main task'),
  trialsPerOtherTask: trialsPer('other', 'Trials per other task'),
  concurrentTrials: ofExecution('concurrentTrials', 'Concurrent trials', (value) => amount(value)),
  platformFaultRetries: ofExecution(
    'platformFaultRetries',
    'Retries after platform faults',
    (value) => amount(value),
  ),
  timeLimitMinutes: ofExecution('timeLimitMinutes', 'Time limit', minutes),
  processors: ofExecution('processors', 'Processors', (value) => amount(value)),
  memoryGb: ofExecution('memoryGb', 'Memory', gigabytes),
  diskGb: ofExecution('diskGb', 'Disk', gigabytes),
  addresses: ofExecution('addresses', 'Outside addresses', (value) => value.join(', ') || 'Off'),
  spendingCap: ofExecution('spendingCap', 'Spending cap', (value) =>
    value === null ? 'None' : sayCap(value),
  ),
  rubricPassMark: ofAnalysis('rubricPassMark', 'Rubric pass mark', (v) =>
    v === null ? 'Each task’s pass mark' : percent(v),
  ),
  judgeModelEntryId: ofAnalysis('judgeModelEntryId', 'Judge', (v) =>
    v === null ? 'Platform default' : 'Selected model',
  ),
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

/** The value of a setting in words. */
export function sayValue<Name extends SettingName>(
  settings: Pick<Settings, Name>,
  name: Name,
): string {
  const { value, reset } = settings[name];
  return definitions[name].say(value, reset.value);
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

/** Each task once: at the version the plan names, or else at its newest. Takes newest first. */
export function tasksToPlan<Version extends { versionId: string; taskId: string }>(
  { tasks }: Pick<Plan, 'tasks'>,
  versions: Version[],
): Version[] {
  const planned = new Set(tasks.map(({ taskVersionId }) => taskVersionId));
  const chosen = new Map<string, Version>();
  for (const version of versions) {
    if (!chosen.has(version.taskId) || planned.has(version.versionId)) {
      chosen.set(version.taskId, version);
    }
  }
  return [...chosen.values()];
}

/** Says how a plan is set. */
export function reviewSettings(
  plan: Plan,
  basis: SettingsBasis & { modelEntries?: { id: string; name: string }[] },
): SettingsReview {
  const overrides: SettingsReview['overrides'] = [];

  const judgeName = (id: string) =>
    basis.modelEntries?.find((m) => m.id === id)?.name ?? 'Unavailable judge';
  function review<Name extends SettingName>(setting: Name) {
    const { name, read, reset, say } = definitions[setting];
    const value = read(plan, basis);
    const above = read(reset(plan, basis), basis);
    const isOwn = JSON.stringify(value) !== JSON.stringify(above);
    if (isOwn) {
      overrides.push({
        setting,
        name,
        value:
          setting === 'judgeModelEntryId' && typeof value === 'string'
            ? judgeName(value)
            : say(value, above),
        default:
          setting === 'judgeModelEntryId' && typeof above === 'string'
            ? judgeName(above)
            : say(above, above),
      });
    }
    const source =
      basis.projectDefaults &&
      setting !== 'tasksUsed' &&
      !Object.hasOwn(emptyPlan.inspection, setting)
        ? ('project' as const)
        : ('platform default' as const);
    return {
      value,
      source: isOwn ? ('this experiment' as const) : source,
      reset: { value: above, source },
    };
  }

  const settings = {
    traceDetail: review('traceDetail'),
    retainedFiles: review('retainedFiles'),
    suggestFailureCauses: review('suggestFailureCauses'),
    tasksUsed: review('tasksUsed'),
    trialsPerMainTask: review('trialsPerMainTask'),
    trialsPerOtherTask: review('trialsPerOtherTask'),
    concurrentTrials: review('concurrentTrials'),
    platformFaultRetries: review('platformFaultRetries'),
    timeLimitMinutes: review('timeLimitMinutes'),
    processors: review('processors'),
    memoryGb: review('memoryGb'),
    diskGb: review('diskGb'),
    addresses: review('addresses'),
    spendingCap: review('spendingCap'),
    rubricPassMark: review('rubricPassMark'),
    judgeModelEntryId: review('judgeModelEntryId'),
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
  basis: SettingsBasis,
  names: SettingName[] = settingsSchema.keyof().options,
): Plan {
  return names.reduce((reset, name) => definitions[name].reset(reset, basis), plan);
}
