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

export const copyVersionSchema = copySchema.extend({
  versionId: z.guid().toLowerCase().optional(),
});
export const copyConfigSchema = copyVersionSchema.extend({ name: typedText.min(1).optional() });
export type ConfigDestination = z.infer<typeof copyConfigSchema>;

const item = z.object({ id: z.guid(), name: z.string() });
export const libraryArchiveSchema = item
  .extend({
    ownerId: z.guid().optional(),
    archivedAt: z.iso.datetime(),
  })
  .array();

export const libraryUsageSchema = z.object({
  harnesses: z.array(
    z.object({
      configId: z.guid(),
      versionId: z.guid(),
      name: z.string(),
      number: z.int(),
      archived: z.boolean(),
    }),
  ),
  deployments: z.array(
    item.extend({
      channel: z.enum(['chat', 'api']),
      current: z.boolean(),
      enabled: z.boolean(),
    }),
  ),
  experiments: z.array(item.extend({ state: z.string() })),
  trials: z.int(),
});
export type LibraryUsage = z.infer<typeof libraryUsageSchema>;
