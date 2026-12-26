import { z } from 'zod';

/** What `GET /api/status` answers. The web UI checks the answer against this same schema. */
export const statusSchema = z.object({
  dependencies: z.array(
    z.object({
      name: z.enum(['postgresql', 'redis', 'grading-service']),
      reachable: z.boolean(),
    }),
  ),
});

export type Status = z.infer<typeof statusSchema>;
export type DependencyStatus = Status['dependencies'][number];
