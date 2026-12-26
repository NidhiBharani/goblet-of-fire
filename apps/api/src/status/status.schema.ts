import { z } from 'zod';

/** What `GET /api/status` answers. The web UI checks the answer against this same schema. */
export const statusSchema = z.object({
  dependencies: z.array(
    z.object({
      name: z.enum(['postgresql', 'redis', 'grading-service']),
      reachable: z.boolean(),
    }),
  ),
  /** Where model calls go. Null when the model gateway, which alone knows, did not answer. */
  proxyLink: z.enum(['set', 'not_set', 'canned_model']).nullable(),
});

export type Status = z.infer<typeof statusSchema>;
export type DependencyStatus = Status['dependencies'][number];
