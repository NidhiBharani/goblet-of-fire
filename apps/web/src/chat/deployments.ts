import { z } from 'zod';

const limits = z.object({ callsPerMinute: z.number(), dailySpendUsd: z.number() });
const pins = {
  modelConfigVersionId: z.guid(),
  harnessConfigVersionId: z.guid(),
  contentHash: z.string(),
  evaluated: z.boolean(),
};
const change = limits.extend({
  id: z.int(),
  action: z.string(),
  changedBy: z.string(),
  createdAt: z.iso.datetime(),
  configVersionId: z.guid(),
  version: z.object({ ...pins, name: z.string(), archived: z.boolean() }),
  enabled: z.boolean(),
});
export const deployments = limits
  .extend({
    id: z.guid(),
    name: z.string(),
    ...pins,
    ownerId: z.guid().nullable(),
    channel: z.enum(['chat', 'api']),
    configVersionId: z.guid(),
    enabled: z.boolean(),
    changes: change.array(),
  })
  .array();
export type Deployment = z.infer<typeof deployments>[number];
export type Edit =
  | { kind: 'New deployment' }
  | {
      kind: 'Switch versions' | 'Enable deployment' | 'Disable deployment' | 'Edit limits';
      row: Deployment;
    }
  | { kind: 'Restore versions'; row: Deployment; change: z.infer<typeof change> };
export const deploymentTitles: Record<Edit['kind'], string> = {
  'New deployment': 'New deployment',
  'Switch versions': 'Deployment versions',
  'Restore versions': 'Version restoration',
  'Enable deployment': 'Deployment activation',
  'Disable deployment': 'Deployment deactivation',
  'Edit limits': 'Deployment limits',
};
export function channelName(channel: Deployment['channel']) {
  return channel === 'api' ? 'API' : 'Chat';
}
export function selection(d: Deployment) {
  return d.changes.find((c) => c.configVersionId === d.configVersionId);
}
