import { z } from 'zod';

const agentSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  profileId: z.string().nullable(),
  taskCount: z.number(),
});
export type AgentSummary = z.infer<typeof agentSummarySchema>;

/** What `GET /api/projects/:projectId/agents` answers. */
export const agentListSchema = z.array(agentSummarySchema);
