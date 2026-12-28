import {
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
import { recordActivity } from '../platform/activity.js';

type Tx = Prisma.TransactionClient;
type Address = { projectId: string; kind: string; id: string };

async function lookup(tx: Tx, { projectId, kind, id }: Partial<Address>) {
  if (!isId(projectId) || !isId(id)) return;
  const query = { where: { projectId, id } };
  switch (kind) {
    case 'model-configs':
      return (await tx.modelConfig.findUnique(query)) ?? undefined;
    case 'harness-configs':
      return (await tx.harnessConfig.findUnique(query)) ?? undefined;
  }
}

const target: FindTarget = (params, db) => lookup(db, params);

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
    default:
      throw new NotFoundException();
  }
  const item = await lookup(tx, address);
  if (!item) throw new NotFoundException();
  checkTarget(caller, 'item.archive', item);

  if (archive) {
    const configVersion =
      kind === 'model-configs'
        ? { modelConfigVersion: { configId: id } }
        : { harnessConfigVersion: { configId: id } };
    const live = await tx.deployment.findFirst({
      where: { projectId, enabled: true, configVersion },
    });
    if (live)
      throw new ConflictException(
        'Switch or disable the live deployment before archiving this config.',
      );
  }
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
