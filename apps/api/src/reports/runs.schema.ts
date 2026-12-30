import { z } from 'zod';
import { runQuery } from '../trail/trail.schema.js';
import type { listRuns, compareRuns, runDetail } from './runs.js';
const id = z.guid().toLowerCase();
export const filters = runQuery.extend({
  scope: z.literal('experiment').optional(),
  experiment: id.optional(),
  config: id.optional(),
  'config-version': id.optional(),
  model: z.string().optional(),
  harness: z.string().optional(),
  agent: id.optional(),
  scoring: z.enum(['current', 'original']).default('current'),
});
export const pair = filters
  .pick({ scoring: true, 'awaiting-diagnosis': true })
  .extend({ a: id, b: id });
export const detailQuery = pair
  .omit({ a: true, b: true })
  .extend({ scoring: z.enum(['current', 'original']).default('original') });
export type Filters = z.infer<typeof filters>;
export type Pair = z.infer<typeof pair>;
type Recorded = { demo?: boolean; demoSource?: string };
export type RunHistory = Awaited<ReturnType<typeof listRuns>> & Recorded;
export type RunRow = RunHistory['runs'][number] & Recorded;
export type RunDetail = Awaited<ReturnType<typeof runDetail>> & Recorded;
export type RunComparison = ReturnType<typeof compareRuns>;
