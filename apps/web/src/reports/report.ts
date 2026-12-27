import { snapshotSchema } from '@goblet/api/report';
import { isComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { z } from 'zod';
export const reportAnswer = snapshotSchema.extend({
  number: z.number().nullable(),
  publishedAt: z.string().nullable(),
  state: z.enum(['draft', 'published']),
  latestVersion: z.number().optional(),
  comparison: z.custom<ComparisonResult>(isComparisonResult).nullable(),
  resultsByAgent: snapshotSchema.shape.byAgent.shape.leftOut,
  findings: z.array(z.object({ config: z.string(), words: z.string() })),
});
export type Report = z.infer<typeof reportAnswer>;
export function configName(r: Report, id: string) {
  const config = r.configs.find((c) => c.versionId === id);
  return config ? config.name + ' v' + String(config.number) : id;
}
