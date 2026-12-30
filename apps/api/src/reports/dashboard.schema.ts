import { z } from 'zod';
import { configVersionSchema } from '../configs/config.schema.js';
import {
  isInterval,
  isRunReliability,
  type Interval,
  type RunReliability,
} from '@goblet/contracts';
export { runQuery as dashboardQuery } from '../trail/trail.schema.js';

const figure = z.object({ value: z.number().nullable(), period: z.string() });
const action = z.object({
  kind: z.enum(['decision', 'task_review', 'access_request']),
  name: z.string(),
  waitsFor: z.string(),
  since: z.string(),
  openAt: z.string(),
});
const decision = action.extend({
  experimentId: z.guid(),
  number: z.number(),
  recommendation: z.string(),
  conclusion: z.string(),
});
const verdict = z.enum(['better', 'worse', 'inconclusive', 'same', 'no_verdict']);
const rate = z
  .object({
    value: z.number(),
    interval: z.object({ level: z.number(), low: z.number(), high: z.number().nullable() }),
  })
  .nullable();
export const runEvidence = z.object({
  // Older demo recordings predate the per-run breakdown.
  tokensPerTrial: rate.default(null),
  medianTime: rate.default(null),
  reliability: z.custom<RunReliability>(isRunReliability).nullable().default(null),
  totalTrials: z.int().nonnegative().optional(),
  scoredTrials: z.int().nonnegative().optional(),
});
const run = z.object({
  id: z.guid(),
  number: z.number(),
  configVersion: configVersionSchema,
  experiment: z.object({ id: z.guid(), name: z.string() }),
  role: z.enum(['baseline', 'compared']),
  state: z.string(),
  endedAt: z.string().nullable(),
  verdict,
  passRate: rate,
  costPerTrial: rate,
  ...runEvidence.shape,
  openAt: z.string(),
  whatWasTried: z.string(),
});
const agent = z.object({ id: z.guid(), name: z.string() });
const allowance = z.object({
  dailySpendUsd: z.number(),
  spentTodayUsd: z.number(),
  unknownReplies: z.number(),
});
export const dashboardSchema = z.object({
  decisionRequired: decision.nullable(),
  baselinePassRate: figure,
  costPerTrial: figure.extend({ estimated: z.boolean().optional() }),
  traceCost: z
    .object({
      calls: z.number(),
      priced: z.number(),
      tokens: z.number(),
      usd: z.number(),
    })
    .optional(),
  budgetUsed: figure.extend({
    comparedWith: z.union([z.number(), z.literal('No budget set')]),
    unknownPriceCalls: z.number(),
  }),
  liveUsage: figure.extend({
    chats: z.number(),
    deployments: z.number(),
    callsByDay: z.array(z.number()),
  }),
  runs: z.array(run),
  pendingActions: z.array(action),
  latestVerdicts: z.array(
    z.object({
      experimentId: z.guid(),
      name: z.string(),
      config: z.string(),
      baseline: z.string(),
      configVersionId: z.guid(),
      verdict,
      points: z.number().nullable(),
      interval: z.custom<Interval>(isInterval).nullable(),
      reasons: z.array(z.string()),
      endedAt: z.string().nullable(),
      openAt: z.string(),
    }),
  ),
  byConfigAndAgent: z.array(
    z.object({
      configVersionId: z.guid(),
      passRate: rate,
      agents: z.array(agent.extend({ passRate: rate })),
    }),
  ),
  deployments: z.array(
    allowance.extend({
      callsPerMinute: z.number(),
      callsLastMinute: z.number(),
      id: z.guid(),
      name: z.string(),
      channel: z.enum(['chat', 'api']),
      enabled: z.boolean(),
      chats: z.number(),
      calls: z.number(),
      configVersionId: z.guid().nullable(),
      version: z.object({ name: z.string(), number: z.number() }).nullable(),
      sharedAllowance: allowance.nullable(),
    }),
  ),
});
export type Dashboard = z.infer<typeof dashboardSchema>;
