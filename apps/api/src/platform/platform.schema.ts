import { z } from 'zod';
import { permissionNames, permissions } from '../access/permissions.js';
import { typedText } from '../typed-text.js';

export const offeredPermissions = permissionNames.filter(
  (p) => permissions[p].applies === 'their-projects' || p === 'model.view' || p === 'adapter.view',
);
const grant = z.enum(['yes', 'own', 'not-own']);
export const customGrants = z
  .partialRecord(z.enum(offeredPermissions), grant)
  .refine(
    (g) => !g['task.review'] || g['task.review'] === 'not-own',
    'Review is only for other people’s tasks.',
  )
  .transform((g) => ({ ...g, 'project.view': 'yes' as const }));
export const roleInput = z
  .object({ name: typedText.min(1).max(100), grants: customGrants })
  .strict();
export type RoleInput = z.infer<typeof roleInput>;
export const roleAnswer = z.object({
  id: z.string(),
  name: z.string(),
  builtIn: z.boolean(),
  grants: z.partialRecord(z.enum(permissionNames), grant),
  inUseBy: z
    .array(z.object({ id: z.guid(), name: z.string(), projectId: z.guid().nullable() }))
    .optional(),
});
export type RoleAnswer = z.infer<typeof roleAnswer>;

export const activityAction = z.enum([
  'signed_in',
  'invited',
  'role_given',
  'role_removed',
  'role_saved',
  'role_deleted',
  'account_deactivated',
  'items_transferred',
  'task_accepted',
  'model_approved',
  'setting_changed',
  'config_made_live',
  'experiment_started',
  'item_renamed',
  'item_disabled',
  'item_enabled',
  'item_archived',
  'item_restored',
  'item_deleted',
]);
const date = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
export const activityQuery = z.object({
  person: z.guid().optional(),
  action: activityAction.optional(),
  from: date.optional(),
  to: date.optional(),
  before: z.guid().optional(),
  /** Leaves out who signed in, to show only what changed. */
  signIns: z.literal('no').optional(),
});
export const activityPage = z.object({
  entries: z.array(
    z.object({
      id: z.guid(),
      at: z.iso.datetime(),
      accountId: z.guid(),
      personName: z.string(),
      action: activityAction,
      targetKind: z.string(),
      targetId: z.guid().nullable(),
      targetName: z.string(),
      projectId: z.guid().nullable(),
      detail: z.string(),
    }),
  ),
  before: z.guid().nullable(),
});
export type ActivityPage = z.infer<typeof activityPage>;

export const setupItem = z.object({
  key: z.enum([
    'proxy_link',
    'model_assignments',
    'harness_adapters',
    'email',
    'people',
    'task_review',
    'workers',
    'containers',
    'storage',
    'database',
    'queue',
    'grading_service',
    'last_restart',
  ]),
  state: z.enum(['ready', 'action_needed', 'default', 'unknown']),
  detail: z.string(),
  fixAt: z.string().nullable(),
});
export const setupAnswer = z.object({
  checklist: z.array(setupItem),
  services: z.array(setupItem),
});
export type SetupItem = z.infer<typeof setupItem>;
export type SetupAnswer = z.infer<typeof setupAnswer>;

export const itemKind = z.enum([
  'experiment',
  'config',
  'task',
  'task_set',
  'profile',
  'model_config',
  'harness_config',
  'skill',
  'seed_memory',
  'deployment',
  'saved_setup',
]);
export const itemQuery = z.object({ show: z.enum(['archived', 'unused', 'active', 'disabled']) });
export const itemAnswer = z.object({
  kind: itemKind,
  id: z.guid(),
  name: z.string(),
  ownerId: z.guid().nullable(),
  disabled: z.boolean(),
  channel: z.enum(['api', 'chat']).nullable().optional(),
  running: z.boolean().optional(),
  projectId: z.guid(),
  archivedAt: z.iso.datetime().nullable(),
  archivedById: z.guid().nullable(),
});
export const deleteConflict = z.object({
  message: z.string(),
  dependents: z.array(
    z.object({
      kind: z.string(),
      id: z.guid(),
      name: z.string(),
      /** Empty for what this person may not open, such as someone else's chat. */
      openAt: z.string().startsWith('/projects/').nullable(),
    }),
  ),
});
export type ItemAnswer = z.infer<typeof itemAnswer>;

export const itemEdit = z.strictObject({ name: typedText.min(1).max(120) });
export const itemAvailability = z.strictObject({ disabled: z.boolean() });
export const renamePermissions: Partial<
  Record<ItemAnswer['kind'], (typeof permissionNames)[number]>
> = {
  model_config: 'config.edit',
  harness_config: 'config.edit',
  seed_memory: 'profile.edit',
  task_set: 'task.edit',
  task: 'task.edit',
  deployment: 'config.live',
  saved_setup: 'experiment.run',
};
export const canDisable = (kind: ItemAnswer['kind']) =>
  [
    'model_config',
    'harness_config',
    'skill',
    'seed_memory',
    'task',
    'task_set',
    'saved_setup',
  ].includes(kind);
