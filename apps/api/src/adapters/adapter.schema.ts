import { z } from 'zod';

export const kitSchema = z.object({
  passed: z.int().nonnegative(),
  total: z.int().nonnegative(),
  failures: z.array(z.string().min(1)),
});
export type Kit = z.infer<typeof kitSchema>;

export const adapterEntrySchema = z.looseObject({
  kind: z.literal('adapter'),
  name: z.string(),
  label: z.string().min(1),
  harness_versions: z.array(z.string()),
  settings: z.record(
    z.string(),
    z.looseObject({
      support: z.enum(['yes', 'no', 'unknown']),
      reason: z.string().optional(),
      applied_by: z.enum(['adapter', 'gateway']).optional(),
      max_characters: z.int().positive().optional(),
      values: z.array(z.string()).optional(),
    }),
  ),
});
export type AdapterEntry = z.infer<typeof adapterEntrySchema>;

export const adapterListSchema = z.array(
  z.object({
    name: z.string(),
    label: z.string(),
    settings: adapterEntrySchema,
    builds: z.array(
      z.object({
        id: z.string(),
        version: z.string(),
        installed: z.boolean(),
        kit: kitSchema,
        usedBy: z.array(
          z.object({
            projectId: z.string(),
            configId: z.string(),
            projectName: z.string(),
            name: z.string(),
            number: z.number(),
            runs: z.array(
              z.object({ id: z.string(), number: z.number(), experimentId: z.string() }),
            ),
          }),
        ),
      }),
    ),
  }),
);
export type AdapterSummary = z.infer<typeof adapterListSchema>[number];
