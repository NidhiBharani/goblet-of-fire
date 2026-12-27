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

const concurrentTrialsRule = 'Concurrent trials is a whole number of 1 or more';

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
  outputUsdPerMillion: z.number().nonnegative(),
});
export type Price = z.infer<typeof priceSchema>;

/** How the trials run. What a saved plan lacks has the default of the Settings sheet. */
export const executionSchema = z.strictObject({
  spendingCap: spendingCapSchema.nullable().default(null),
  /** The most trials of the experiment that run together, however many places the machine has. */
  concurrentTrials: z.int(concurrentTrialsRule).min(1, concurrentTrialsRule).default(4),
});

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

/**
 * What an experiment is planned to compare, as one document (ADR-0013). A draft may leave parts
 * open. There is one list of tasks and one pair of trial counts, so every config gets the same.
 */
export const planSchema = z.strictObject({
  /** The config version the others are compared with. */
  baselineId: versionId.nullable(),
  compared: z.array(
    z.strictObject({
      configVersionId: versionId,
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
  /** By model entry id. An absent price is unknown, even for a model used more than once. */
  prices: z.record(versionId, priceSchema).default({}),
  execution: executionSchema.prefault({}),
  analysis: analysisSchema.prefault({}),
  /** Null until one is chosen, and in a draft from before the planner. */
  sampleSize: chosenSampleSizeSchema.nullable().default(null),
});
export type Plan = z.infer<typeof planSchema>;

/** The plan of a new experiment, with the defaults of the Settings sheet. */
export const emptyPlan: Plan = {
  baselineId: null,
  compared: [],
  hypothesis: '',
  agentIds: [],
  tasks: [],
  trialsPerTask: { main: 5, other: 5 },
  prices: {},
  execution: executionSchema.parse({}),
  analysis: analysisSchema.parse({}),
  sampleSize: null,
};
