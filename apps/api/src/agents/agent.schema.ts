import { z } from 'zod';
import { typedText } from '../typed-text.js';

export const agentSummarySchema = z.object({
  ownerId: z.guid().optional(),
  archivedAt: z.iso.datetime().optional(),
  id: z.string(),
  name: z.string(),
  profileId: z.string().nullable(),
  taskCount: z.number(),
  warning: z.string().nullable(),
});
export type AgentSummary = z.infer<typeof agentSummarySchema>;

/** What `GET /api/projects/:projectId/agents` answers. */
export const agentListSchema = z.array(agentSummarySchema);

export const agentChangeSchema = z.strictObject({
  name: typedText.pipe(z.string().min(1)),
  profileId: z.guid().toLowerCase(),
});
export type AgentChange = z.infer<typeof agentChangeSchema>;
