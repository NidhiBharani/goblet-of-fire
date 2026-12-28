import {
  BadRequestException,
  Get,
  ConflictException,
  Controller,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { checkTarget } from '../access/access.guard.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, type FindTarget } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { resourcePin, versionUsage } from './version-usage.js';
import { checkResources } from './component-support.js';
import { harnessSettingsSchema } from './config.schema.js';
import { recordActivity } from '../platform/activity.js';

type Tx = Prisma.TransactionClient;
type Address = { projectId: string; kind: string; id: string };

// Skills and seed memories retain their original author even after another
// editor saves a new version. Built-in resources without an author are admin-only.
async function items(tx: Tx, projectId: string, kind: string, id?: string) {
  const query = {
    where: { projectId, ...(id ? { id } : { archivedAt: { not: null } }) },
    orderBy: { archivedAt: 'desc' },
    select: { projectId: true, id: true, name: true, archivedAt: true },
  } as const;
  const config = { ...query, select: { ...query.select, ownerId: true } } as const;
  const resource = {
    ...query,
    select: {
      ...query.select,
      versions: { where: { number: 1 }, select: { savedById: true } },
    },
  } as const;
  switch (kind) {
    case 'model-configs':
      return tx.modelConfig.findMany(config);
    case 'harness-configs':
      return tx.harnessConfig.findMany(config);
    case 'skills':
    case 'seed-memories': {
      const rows =
        kind === 'skills'
          ? await tx.skill.findMany(resource)
          : await tx.seedMemory.findMany(resource);
      return rows.map(({ versions, ...item }) => {
        const ownerId = versions[0]?.savedById;
        return ownerId ? { ...item, ownerId } : item;
      });
    }
    default:
      throw new NotFoundException();
  }
}

const target: FindTarget = async ({ projectId, kind, id }, db) => {
  if (kind && isId(projectId) && isId(id)) return (await items(db, projectId, kind, id))[0];
};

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
        'Restore the archived skills and seed memories used by this harness config first.',
      );
    throw error;
  }
}

async function change(tx: Tx, address: Address, caller: Caller, archive: boolean) {
  const { projectId, kind, id } = address;
  const data = {
    archivedAt: archive ? new Date() : null,
    archivedById: archive ? caller.id : null,
  };
  // The update takes the lock paired with selectedVersions' FOR SHARE. Recheck
  // ownership and dependencies after waiting. Any refusal rolls this change back.
  const update = { where: { projectId, id }, data };
  switch (kind) {
    case 'model-configs':
      await tx.modelConfig.update(update);
      break;
    case 'harness-configs':
      await tx.harnessConfig.update(update);
      break;
    case 'skills':
      await tx.skill.update(update);
      break;
    case 'seed-memories':
      await tx.seedMemory.update(update);
      break;
    default:
      throw new NotFoundException();
  }
  const [item] = await items(tx, projectId, kind, id);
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

@Controller('projects/:projectId')
export class LibraryController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get('library/:kind/:versionId/usage')
  @Needs('config.view', projectInAddress)
  usage(
    @Param('projectId') projectId: string,
    @Param('kind') kind: string,
    @Param('versionId') versionId: string,
    @CurrentCaller() caller: Caller,
  ) {
    return versionUsage(this.db, caller, projectId, kind, versionId);
  }

  @Get('library/:kind/archived')
  @Needs('config.view', projectInAddress)
  archived(@Param('projectId') projectId: string, @Param('kind') kind: string) {
    return items(this.db, projectId, kind);
  }

  @Post(':kind/:id/archive')
  @Needs('item.archive', target)
  archive(@Param() address: Address, @CurrentCaller() caller: Caller) {
    return this.db.$transaction((tx) => change(tx, address, caller, true));
  }

  @Post(':kind/:id/restore')
  @Needs('item.archive', target)
  restore(@Param() address: Address, @CurrentCaller() caller: Caller) {
    return this.db.$transaction((tx) => change(tx, address, caller, false));
  }
}
