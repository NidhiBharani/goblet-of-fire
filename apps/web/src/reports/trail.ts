import { kindSchema, partSchema, type Trail } from '@goblet/api/trail';
import { z } from 'zod';
const value = z.union([z.string(), z.object({ hidden: z.literal(true) })]).nullable();
export const differences = z.array(
  z.object({ part: partSchema, name: z.string(), before: value, after: value }),
);
export function visible(v: z.infer<typeof value>) {
  return v && typeof v === 'object' ? 'Hidden' : v;
}
const named = z.object({ id: z.string(), name: z.string() });
export const trail = z.object({
  entries: z.array(
    z.object({
      kind: kindSchema,
      itemId: z.string(),
      itemName: z.string(),
      versionId: z.string(),
      number: z.number().nullable(),
      at: z.string(),
      reason: z.string().nullable(),
      startedFromId: z.string().nullable(),
      savedById: z.string().nullable(),
      by: named.nullable(),
      differences,
      effect: z.object({
        kind: z.enum(['new_runs', 'rerun_task', 'rescore', 'none']),
        savedReplies: z.number(),
        free: z.boolean(),
      }),
      usedBy: z.object({
        configs: z.array(
          z.object({
            configId: z.string(),
            name: z.string(),
            versionId: z.string(),
            number: z.number(),
          }),
        ),
        runs: z.array(
          z.object({ runId: z.string(), number: z.number(), experimentId: z.string() }),
        ),
      }),
    }),
  ),
  authors: z.array(named),
  total: z.number(),
  cursor: z.string().nullable(),
  countByPart: z.record(z.string(), z.number()),
}) satisfies z.ZodType<Trail>;
