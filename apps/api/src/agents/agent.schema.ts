import { z } from 'zod';

/** Historical names used by locked plans and recorded results. */
export const agentSummarySchema = z.object({ id: z.string(), name: z.string() });
export type AgentSummary = z.infer<typeof agentSummarySchema>;
export const agentListSchema = z.array(agentSummarySchema);
