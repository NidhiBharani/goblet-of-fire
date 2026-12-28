import { z } from 'zod';

const limits = z.object({ callsPerMinute: z.number(), dailySpendUsd: z.number() });
const change = z.object({
  id: z.int(),
  action: z.string(),
  changedBy: z.string(),
  createdAt: z.iso.datetime(),
  configVersionId: z.guid().nullable(),
  version: z.object({ name: z.string(), number: z.number(), archived: z.boolean() }).nullable(),
  unresolved: z.boolean(),
  enabled: z.boolean().nullable(),
  callsPerMinute: z.number().nullable(),
  dailySpendUsd: z.number().nullable(),
});
export const deployments = limits
  .extend({
    id: z.guid(),
    name: z.string(),
    legacyAgentId: z.guid().nullable(),
    channel: z.enum(['chat', 'api']),
    configVersionId: z.guid().nullable(),
    enabled: z.boolean(),
    sharedAllowance: limits.pick({ dailySpendUsd: true }).nullable(),
    changes: change.array(),
  })
  .array();
export type Deployment = z.infer<typeof deployments>[number];
export type Edit =
  | { kind: 'New deployment' }
  | {
      kind: 'Switch version' | 'Enable deployment' | 'Disable deployment' | 'Edit limits';
      row: Deployment;
    }
  | { kind: 'Restore version'; row: Deployment; change: z.infer<typeof change> };
export function channelName(channel: Deployment['channel']) {
  return channel === 'api' ? 'API' : 'Chat';
}
export function selection(d: Deployment) {
  return d.changes.find((c) => c.configVersionId === d.configVersionId);
}
