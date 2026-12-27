import { z } from 'zod';
import { typedText } from '../typed-text.js';
import { sampleSizeSchema } from './sample-size.schema.js';

const versionId = z.guid().toLowerCase();
/**
 * The number of trials per main task (`request.trials`) that a person took from the sample size
 * planner: what it was asked then, what it answered, and why they chose it. It says why the
 * experiment has its size, so it stays as it was when the plan changes afterwards.
 */
const chosenSampleSizeSchema = sampleSizeSchema.extend({
  reason: typedText.pipe(
    z.string().min(1, 'Write why this number of trials was chosen').max(2_000),
  ),
});
export type ChosenSampleSize = z.infer<typeof chosenSampleSizeSchema>;

const trialCount = z.int('Use a whole number of trials').min(1, 'Use at least 1 trial per task');

export const confidenceLevels = [90, 95, 99] as const;
export const resultGroupings = ['agent', 'grader', 'measure', 'off'] as const;

const minimumDifferenceRule =
  'The minimum difference is none, or more than 0 and at most 100 points';
const maximumUnscoredRule = 'The maximum of unscored trials is from 0 to 100%';

/** How the results will be analysed. What a saved plan lacks has the default of the Settings sheet. */
const analysisSchema = z.strictObject({
  /** In percent. */
  confidenceLevel: z.literal(confidenceLevels, 'The confidence level is 90, 95 or 99%').default(95),
  /** In points. With null every difference counts, and no verdict is Same. */
  minimumDifference: z
    .number(minimumDifferenceRule)
    .gt(0, minimumDifferenceRule)
    .max(100, minimumDifferenceRule)
    .nullable()
    .default(null),
  /** In percent of the trials of a config. Above it there is no verdict. */
  maximumUnscored: z
    .number(maximumUnscoredRule)
    .min(0, maximumUnscoredRule)
    .max(100, maximumUnscoredRule)
    .default(5),
  groupBy: z
    .enum(resultGroupings, 'Results are grouped by agent, grader or measure, or grouping is off')
    .default('agent'),
});

/** Fewer main tasks than this give no verdict (docs/prd/rules.md, step 9). */
export const MAIN_TASKS_FOR_A_VERDICT = 10;

export const presetSchema = z.enum([
  'model comparison',
  'harness comparison',
  'harness upgrade',
  'skill impact',
  'memory impact',
]);
export type Preset = z.infer<typeof presetSchema>;

const combinable: Preset[] = ['memory impact', 'harness comparison', 'model comparison'];

/** Whether one experiment can have these presets, on one baseline. */
export function canCombine(presets: Preset[]): boolean {
  if (new Set(presets).size < presets.length) return false;
  return presets.length < 2 || presets.every((preset) => combinable.includes(preset));
}

/**
 * What an experiment is planned to compare, as one document (ADR-0013). A draft may leave parts
 * open. There is one list of tasks and one pair of trial counts, so every config gets the same.
 */
export const planSchema = z.strictObject({
  taskSetVersionId: versionId.nullable().default(null),
  /** What the experiment varies. Empty in one planned by hand, and in a draft from before presets. */
  presets: z
    .array(presetSchema)
    .refine(
      canCombine,
      'Only memory impact, harness comparison and model comparison can be combined, each once',
    )
    .default([]),
  /** The config version the others are compared with. */
  baselineId: versionId.nullable(),
  compared: z.array(
    z.strictObject({
      configVersionId: versionId,
      /** Each asks for one more comparison with the baseline on this agent's tasks alone. */
      verdictAgentIds: z.array(versionId).optional(),
      label: typedText.pipe(z.string().min(1, 'Give every compared config a label').max(80)),
    }),
  ),
  hypothesis: typedText.pipe(z.string().max(5_000)),
  /** Whose tasks the experiment covers. */
  agentIds: z.array(versionId),
  tasks: z.array(
    z.strictObject({
      taskVersionId: versionId,
      /** Main tasks decide the verdict. The others only check that nothing else got worse. */
      main: z.boolean(),
    }),
  ),
  trialsPerTask: z.strictObject({ main: trialCount, other: trialCount }),
  analysis: analysisSchema.prefault({}),
  /** Null until one is chosen, and in a draft from before the planner. */
  sampleSize: chosenSampleSizeSchema.nullable().default(null),
});
export type Plan = z.infer<typeof planSchema>;

export function plannedComparisons({ compared }: Plan): number {
  return compared.reduce((count, one) => count + 1 + (one.verdictAgentIds?.length ?? 0), 0);
}

/** A config version as one of the compared, under a label the person can change. */
export function comparedAs(version: {
  versionId: string;
  name: string;
  number: number;
}): Plan['compared'][number] {
  const { versionId, name, number } = version;
  return { configVersionId: versionId, label: `${name} v${String(number)}`.slice(0, 80) };
}

/** The plan of a new experiment, with the defaults of the Settings sheet. */
export const emptyPlan: Plan = {
  taskSetVersionId: null,
  presets: [],
  baselineId: null,
  compared: [],
  hypothesis: '',
  agentIds: [],
  tasks: [],
  trialsPerTask: { main: 5, other: 5 },
  analysis: analysisSchema.parse({}),
  sampleSize: null,
};
