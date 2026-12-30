import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Caller } from '../access/caller.js';
import { checkTarget } from '../access/access.guard.js';
import { recordActivity } from './activity.js';
import { canDisable, renamePermissions, type ItemAnswer } from './platform.schema.js';
import type { Tx } from '../database/database.js';

export async function updateItem(
  tx: Tx,
  item: ItemAnswer,
  caller: Caller,
  data: { name: string } | { disabled: boolean },
) {
  const { kind, id, projectId, ownerId } = item;
  if ('name' in data) {
    const permission = renamePermissions[kind];
    if (!permission) throw new ConflictException('Edit this item in its version editor.');
    checkTarget(caller, permission, ownerId ? { projectId, ownerId } : { projectId });
    if (kind === 'saved_setup' && !caller.admin && ownerId !== caller.id)
      throw new ForbiddenException();
  } else if (!canDisable(kind))
    throw new ConflictException('Use the controls on this item’s page.');
  if (item.archivedAt) throw new ConflictException('Restore the archived item first.');
  const update = { where: { id, projectId, archivedAt: null }, data };
  switch (kind) {
    case 'model_config':
      await tx.modelConfig.update(update);
      break;
    case 'harness_config':
      await tx.harnessConfig.update(update);
      break;
    case 'skill':
      if ('disabled' in data) await tx.skill.update({ ...update, data });
      break;
    case 'seed_memory':
      await tx.seedMemory.update(update);
      break;
    case 'task':
      await tx.task.update(update);
      break;
    case 'task_set':
      await tx.taskSet.update(update);
      break;
    case 'saved_setup':
      await tx.savedSetup.update(update);
      break;
    case 'deployment':
      if ('name' in data) await tx.deployment.update({ ...update, data });
      break;
    default:
      throw new ConflictException('This item cannot be changed here.');
  }
  // Selection takes a shared lock on library rows. Check after updating so
  // a publication that won the race is visible, and roll back on conflict.
  if (
    'disabled' in data &&
    data.disabled &&
    ['model_config', 'harness_config', 'skill', 'seed_memory'].includes(kind)
  ) {
    const live = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM library_snapshots(${kind},${id}::uuid) s
      JOIN "Deployment" d ON d."configVersionId"=s.id WHERE d.enabled LIMIT 1`;
    if (live.length) throw new ConflictException('Switch or disable the live deployment first.');
  }
  await recordActivity(tx, {
    projectId,
    accountId: caller.id,
    action: 'name' in data ? 'item_renamed' : data.disabled ? 'item_disabled' : 'item_enabled',
    targetKind: kind,
    targetId: id,
    targetName: item.name,
    detail: 'name' in data ? data.name : '',
  });
  return { ...item, ...data };
}
