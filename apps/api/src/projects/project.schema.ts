import { z } from 'zod';

/** What `GET /api/projects/:projectId` answers. */
export const projectSchema = z.object({ id: z.string(), name: z.string() });
export type ProjectAnswer = z.infer<typeof projectSchema>;
