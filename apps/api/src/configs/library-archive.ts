import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { checkTarget } from '../access/access.guard.js';
import type { Caller } from '../access/caller.js';
import { recordActivity } from '../platform/activity.js';
import { checkResources } from './component-support.js';
import { harnessSettingsSchema } from './config.schema.js';
import { library } from './library.js';
import { resourcePin } from './version-usage.js';
import type { Tx } from '../database/database.js';

export type Address = { projectId: string; kind: string; id: string };

async function requireUnused(tx: Tx, { projectId, kind, id }: Address) {
  if (kind === 'skills' || kind === 'seed-memories') {
    const pins =
      kind === 'skills'
        ? await tx.skillVersion.findMany({ where: { skillId: id }, select: { id: true } })
        : await tx.seedMemoryVersion.findMany({
            where: { seedMemoryId: id },
            select: { id: true },
          });
    const active = await tx.harnessConfigVersion.findFirst({
      where: {
        config: { projectId, archivedAt: null },
        OR: pins.map((pin) => ({
          settings: resourcePin(kind, pin.id),
        })),
      },
      select: { id: true },
    });
    if (active)
      throw new ConflictException(
        'Archive the harness configs that use this resource first. Check version usage for details.',
      );
    return;
  }
  const configVersion =
    kind === 'model-configs'
      ? { modelConfigVersion: { configId: id } }
      : { harnessConfigVersion: { configId: id } };
  const live = await tx.deployment.findFirst({
    where: { projectId, enabled: true, configVersion },
    select: { id: true },
  });
  if (live)
    throw new ConflictException(
      'Switch or disable the live deployment before archiving this config.',
    );
}

async function requireResources(tx: Tx, { projectId, id }: Address) {
  const versions = await tx.harnessConfigVersion.findMany({
    where: { configId: id },
    select: { settings: true },
  });
  try {
    for (const version of versions) {
      await checkResources(tx, projectId, harnessSettingsSchema.parse(version.settings));
    }
  } catch (error) {
    if (error instanceof BadRequestException)
      throw new ConflictException(
        'Restore or enable the skills and seed memories used by this harness config first.',
      );
    throw error;
  }
}

export async function changeLibraryArchive(
  tx: Tx,
  address: Address,
  caller: Caller,
  archive: boolean,
) {
  const { projectId, kind, id } = address;
  const data = {
    archivedAt: archive ? new Date() : null,
    archivedById: archive ? caller.id : null,
  };
  // The update takes the lock paired with selectedVersions' FOR SHARE. Recheck
  // ownership and dependencies after waiting. Any refusal rolls this change back.
  const entries = library(tx, projectId, kind);
  await entries.archive(id, data);
  const [item] = await entries.items(id);
  if (!item) throw new NotFoundException();
  checkTarget(caller, 'item.archive', item);

  if (archive) await requireUnused(tx, address);
  else if (kind === 'harness-configs') await requireResources(tx, address);
  await recordActivity(tx, {
    accountId: caller.id,
    action: archive ? 'item_archived' : 'item_restored',
    projectId,
    targetKind: kind,
    targetId: id,
    targetName: item.name,
  });
  return { id, ...data };
}
