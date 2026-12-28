import { z } from 'zod';
import { runQuery } from '../trail/trail.schema.js';
export const exportQuery = runQuery.extend({
  format: z.enum(['json', 'csv']),
  scoring: z.enum(['original', 'current']).default('current'),
});
export type ExportQuery = z.infer<typeof exportQuery>;
export type ExperimentExport = Awaited<ReturnType<typeof import('./export.js').download>>;
