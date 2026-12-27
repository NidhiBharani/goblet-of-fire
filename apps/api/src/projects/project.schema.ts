import { z } from 'zod';
import { typedText } from '../typed-text.js';

/** What `GET /api/projects/:projectId` answers. */
export const projectSchema = z.object({
  demo: z.boolean().optional(),
  demoSource: z.string().optional(),
  id: z.string(),
  name: z.string(),
  archivedAt: z.iso.datetime().nullable(),
  archivedById: z.string().nullable(),
});
export type ProjectAnswer = z.infer<typeof projectSchema>;

export const projectNameSchema = z.strictObject({ name: typedText.pipe(z.string().min(1)) });
export type ProjectName = z.infer<typeof projectNameSchema>;
export const projectListSchema = projectSchema.array();

export const copySchema = z.strictObject({ projectId: z.guid().toLowerCase() });
export type CopyDestination = z.infer<typeof copySchema>;
