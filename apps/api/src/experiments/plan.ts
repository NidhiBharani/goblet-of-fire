import { z } from 'zod';
import { tidyAddresses } from '../experiment-limits/tidy-address.js';
import { typedText } from '../typed-text.js';
import { matrixSchema } from './matrix.schema.js';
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

const usdRule = 'A spending cap is a number of dollars above zero';
const tokensRule = 'A cap in tokens is a whole number of 1 or more';

/** What an experiment may spend before it pauses. In tokens, no price has to be known. */
export const spendingCapSchema = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('usd'), amount: z.number(usdRule).positive(usdRule) }),
  z.strictObject({ unit: z.literal('tokens'), amount: z.int(tokensRule).min(1, tokensRule) }),
]);
export type SpendingCap = z.infer<typeof spendingCapSchema>;

export const priceSchema = z.strictObject({
  inputUsdPerMillion: z.number().nonnegative(),
  cachedInputUsdPerMillion: z.number().nonnegative().optional(),
  outputUsdPerMillion: z.number().nonnegative(),
});
export type Price = z.infer<typeof priceSchema>;

export const confidenceLevels = [90, 95, 99] as const;
export const resultGroupings = ['grader', 'measure', 'off'] as const;

const minimumDifferenceRule =
  'The minimum difference is none, or more than 0 and at most 100 points';
const maximumUnscoredRule = 'The maximum of unscored trials is from 0 to 100%';

/** How the results will be analysed. What a saved plan lacks has the default of the Settings sheet. */
const analysisSchema = z.strictObject({
  rubricPassMark: z.number().positive().max(100).nullable().default(null),
  judgeModelEntryId: versionId.nullable().default(null),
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
    .enum(
      ['agent', ...resultGroupings],
      'Results are grouped by grader or measure, or grouping is off',
    )
    .default('measure'),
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

const concurrentTrialsRule = 'Concurrent trials is a whole number of 1 or more';
const retriesRule = 'Retries after platform faults is a whole number from 0 to 10';

function amountAboveZero(name: string) {
  const rule = `${name} must be a number above zero`;
  return z.number(rule).positive(rule);
}

/**
 * How the trials run, inside the experiment limits. All but the concurrent trials and the
 * spending cap are the terms of every trial. What a saved plan lacks has the default of the Settings sheet.
 */
export const executionSchema = z.strictObject({
  /** What it may spend. A draft can be without one, but not start. */
  spendingCap: spendingCapSchema.nullable().default(null),
  /** The most trials of the experiment that run at once. */
  concurrentTrials: z.int(concurrentTrialsRule).min(1, concurrentTrialsRule).default(4),
  platformFaultRetries: z.int(retriesRule).min(0, retriesRule).max(10, retriesRule).default(3),
  timeLimitMinutes: amountAboveZero('The time limit').default(10),
  // The container takes whole NanoCpus and bytes. A limit rounded down to zero can be unlimited.
  processors: amountAboveZero('Processors')
    .min(1e-9, 'Processors must be at least one billionth of a processor')
    .default(2),
  memoryGb: amountAboveZero('Memory')
    .min(1 / 1024 ** 3, 'Memory must be at least one byte')
    .default(4),
  diskGb: amountAboveZero('Disk')
    .min(1 / 1024 ** 3, 'Disk must be at least one byte')
    .default(10),
  /** The domains its trials may open, where their task needs them. Empty means none. */
  addresses: z.array(z.string()).transform(tidyAddresses).default([]),
});
export type Execution = z.infer<typeof executionSchema>;

/**
 * What an experiment is planned to compare, as one document (ADR-0013). A draft may leave parts
 * open. There is one list of tasks and one pair of trial counts, so every config gets the same.
 */
export const inspectionSchema = z.strictObject({
  traceDetail: z.enum(['full', 'without_tool_output']).default('full'),
  retainedFiles: z
    .enum(['every_changed_file', 'failed_trials', 'none'])
    .default('every_changed_file'),
  suggestFailureCauses: z.boolean().default(false),
});

export const comparisonPairSchema = z.strictObject({
  referenceId: versionId,
  configVersionId: versionId,
});
export type ComparisonPair = z.infer<typeof comparisonPairSchema>;

export const planSchema = z.strictObject({
  /** External marks are explicitly requested before locking. Normal plans keep their API Judge. */
  oracle: z.boolean().optional(),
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
  /** Additional pairs of effective runs. Every other run already faces the overall baseline. */
  comparisons: z.array(comparisonPairSchema).optional(),
  /** Generated by the server. Changes to selections go through the matrix route. */
  matrix: matrixSchema.optional(),
  hypothesis: typedText.pipe(z.string().max(5_000)),
  /** Only present on historical plans. */
  agentIds: z.array(versionId).optional(),
  /** A derived draft retains only unambiguous choices until the first explicit save. */
  sourceProfiles: z.record(versionId, versionId).optional(),
  tasks: z.array(
    z.strictObject({
      taskVersionId: versionId,
      /** Main tasks decide the verdict. The others only check that nothing else got worse. */
      main: z.boolean(),
    }),
  ),
  trialsPerTask: z.strictObject({ main: trialCount, other: trialCount }),
  /** Keyed by model entry version, or entry for a shared rate. Manual prices omit catalog. */
  prices: z
    .record(versionId, priceSchema.extend({ catalog: z.literal(true).optional() }))
    .default({}),
  inspection: inspectionSchema.prefault({}),
  execution: executionSchema.prefault({}),
  analysis: analysisSchema.prefault({}),
  /** Null until one is chosen, and in a draft from before the planner. */
  sampleSize: chosenSampleSizeSchema.nullable().default(null),
});
export type Plan = z.infer<typeof planSchema>;

/** Keep the first requested direction after selections have been resolved to distinct runs. */
export function uniqueComparisons(
  baselineId: string | null,
  comparisons: ComparisonPair[],
): ComparisonPair[] {
  return Array.from(distinctComparisons(baselineId, comparisons));
}

/** Iterate lazily so a large Cartesian product can stop before expanding all pairs. */
export function* distinctComparisons(
  baselineId: string | null,
  comparisons: Iterable<ComparisonPair>,
) {
  const seen = new Set<string>();
  for (const pair of comparisons) {
    const { referenceId, configVersionId } = pair;
    if (
      referenceId === configVersionId ||
      referenceId === baselineId ||
      configVersionId === baselineId
    )
      continue;
    const key = [referenceId, configVersionId].sort().join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    yield pair;
  }
}

export function comparisonProblem(plan: Plan): string | null {
  if (!plan.comparisons?.length) return null;
  const selected = new Set([plan.baselineId, ...plan.compared.map((one) => one.configVersionId)]);
  return plan.comparisons.some(
    ({ referenceId, configVersionId }) =>
      !selected.has(referenceId) || !selected.has(configVersionId),
  )
    ? 'Choose both sides of each comparison from the selected configs.'
    : null;
}

/** One ordered comparison family, independent of the number of trials or runs. */
export function plannedPairs({
  baselineId,
  compared,
  comparisons,
}: Plan): (ComparisonPair & Pick<Plan['compared'][number], 'verdictAgentIds'>)[] {
  if (!baselineId) return [];
  return [
    ...compared.map(({ configVersionId, verdictAgentIds }) => ({
      referenceId: baselineId,
      configVersionId,
      verdictAgentIds,
    })),
    ...uniqueComparisons(baselineId, comparisons ?? []),
  ];
}

export function plannedComparisons(plan: Plan): number {
  return plannedPairs(plan).reduce(
    (count, one) => count + 1 + (one.verdictAgentIds?.length ?? 0),
    0,
  );
}

/** Compact label for lists in which the baseline is implicit. */
export function comparisonLabel(plan: Plan, referenceId: string, configVersionId: string) {
  const name = (id: string) => plan.compared.find((one) => one.configVersionId === id)?.label ?? id;
  const other = name(configVersionId);
  return referenceId === plan.baselineId ? other : other + ' against ' + name(referenceId);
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

/** One of the compared, now another version. A label the person has not edited names that version. */
export function nowComparing(
  one: Plan['compared'][number],
  from: Parameters<typeof comparedAs>[0] | undefined,
  to: Parameters<typeof comparedAs>[0],
): Plan['compared'][number] {
  const { configVersionId, label } = comparedAs(to);
  const isEdited = !from || one.label !== comparedAs(from).label;
  return { ...one, configVersionId, label: isEdited ? one.label : label };
}

/** The plan of a new experiment, with the defaults of the Settings sheet. */
export const emptyPlan: Plan = {
  taskSetVersionId: null,
  presets: [],
  baselineId: null,
  compared: [],
  hypothesis: '',
  tasks: [],
  trialsPerTask: { main: 5, other: 5 },
  prices: {},
  inspection: inspectionSchema.parse({}),
  execution: executionSchema.parse({}),
  analysis: analysisSchema.parse({}),
  sampleSize: null,
};

// Only editable plans use the current comparison rules. Never rewrite a lock or a repeat.
export function editablePlan(plan: Plan): Plan {
  const draft = { ...plan };
  delete draft.agentIds;
  delete draft.sourceProfiles;
  draft.compared = plan.compared.map(({ configVersionId, label }) => ({ configVersionId, label }));
  if (plan.analysis.groupBy === 'agent') draft.analysis = { ...plan.analysis, groupBy: 'measure' };
  return draft;
}

/** Keep the lock intact while carrying later changes into reviews and new plans. */
export function effectivePlan(
  row: {
    plan: unknown;
    lockedAt: Date | null;
    spendingCap: unknown;
    concurrentTrials: number | null;
  },
  execution?: Execution,
): Plan {
  const plan = planSchema.parse({
    execution,
    ...z.record(z.string(), z.unknown()).parse(row.plan),
  });
  if (row.lockedAt) {
    plan.execution.spendingCap = spendingCapSchema.nullable().parse(row.spendingCap);
    plan.execution.concurrentTrials = row.concurrentTrials ?? plan.execution.concurrentTrials;
  }
  return plan;
}
