import {
  Body,
  Put,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { checkTarget } from '../access/access.guard.js';
import { CurrentCaller, platformGrants, projectGrants, type Caller } from '../access/caller.js';
import { IN_ANY_PROJECT, Needs, type FindTarget } from '../access/needs.js';
import type { Tx } from '../accounts/people.js';
import { servingProfile } from '../chat/deployments.js';
import { Database } from '../database/database.js';
import { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { recordActivity } from './activity.js';
import { changeLibraryArchive } from '../configs/library-archive.js';
import { explainSaveError } from '../projects/names.js';
import { updateItem } from './update-item.js';
import { removeItem } from './delete.js';
import {
  itemAvailability,
  itemEdit,
  itemAnswer,
  itemKind,
  itemQuery,
  type ItemAnswer,
} from './platform.schema.js';

type Address = { projectId: string; kind: string; itemId: string };
const row = itemAnswer
  .extend({ archivedAt: z.date().nullable() })
  .transform((r) => ({ ...r, archivedAt: r.archivedAt?.toISOString() ?? null }));
async function lookup(tx: Tx, { projectId, kind, itemId }: Partial<Address>) {
  if (!isId(projectId) || !isId(itemId) || !itemKind.safeParse(kind).success) return;
  return row
    .array()
    .parse(
      await tx.$queryRaw`SELECT * FROM managed_item WHERE "projectId"=${projectId}::uuid AND kind=${kind} AND id=${itemId}::uuid`,
    )[0];
}
function accessTarget({ projectId, ownerId }: ItemAnswer) {
  return ownerId ? { projectId, ownerId } : { projectId };
}
const target: FindTarget = async (p, db) => {
  const item = await lookup(db, p);
  return item && accessTarget(item);
};
const libraries: Partial<Record<ItemAnswer['kind'], string>> = {
  model_config: 'model-configs',
  harness_config: 'harness-configs',
  skill: 'skills',
  seed_memory: 'seed-memories',
} as const;

async function setArchived(
  tx: Tx,
  { kind, id, projectId }: ItemAnswer,
  archivedById: string | null,
) {
  const data = { archivedById, archivedAt: archivedById ? new Date() : null };
  const update = { where: { id }, data };
  switch (kind) {
    case 'deployment':
      if (!(await tx.deployment.updateMany({ where: { id, enabled: false }, data })).count)
        throw new ConflictException('Disable this deployment before archiving it.');
      break;
    case 'saved_setup':
      await tx.savedSetup.update(update);
      break;
    case 'config':
      if (archivedById) {
        const active = await tx.deployment.findFirst({
          where: { projectId, enabled: true, configVersion: { configId: id } },
        });
        if (active)
          throw new ConflictException(
            'Disable or switch ' + active.name + ' before archiving this config.',
          );
      }
      await tx.config.update(update);
      break;
    case 'task_set':
      if (archivedById && (await tx.task.findFirst({ where: { taskSetId: id, archivedAt: null } })))
        throw new ConflictException('Archive the active tasks in this set first.');
      await tx.taskSet.update(update);
      break;
    case 'task':
      if (
        !archivedById &&
        (await tx.task.findFirst({
          where: { id, taskSet: { archivedAt: { not: null } } },
        }))
      )
        throw new ConflictException('Restore the owning task set first.');
      await tx.task.update(update);
      break;
    case 'profile':
      if (archivedById) {
        const active = await servingProfile(tx, projectId, id);
        if (active)
          throw new ConflictException(
            'Disable or switch ' + active.name + ' before archiving this profile.',
          );
      }
      await tx.behaviourProfile.update(update);
      break;
    case 'experiment':
      if (
        !(
          await tx.experiment.updateMany({
            where: { id, state: { notIn: ['running', 'paused'] } },
            data,
          })
        ).count
      )
        throw new ConflictException('Finish or cancel this experiment first.');
  }
  return { ...data, archivedAt: data.archivedAt?.toISOString() ?? null };
}
@Controller('projects/:projectId/items')
export class ItemsController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @Needs('item.archive', IN_ANY_PROJECT)
  async list(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: itemQuery }) q: z.infer<typeof itemQuery>,
  ): Promise<ItemAnswer[]> {
    const scope =
      platformGrants(caller)['item.archive'] ?? projectGrants(caller, projectId)['item.archive'];
    if (!scope) checkTarget(caller, 'item.archive', { projectId });
    if (!isId(projectId)) throw new NotFoundException();
    const where =
      q.show === 'archived'
        ? Prisma.sql`i."archivedAt" IS NOT NULL`
        : q.show === 'active'
          ? Prisma.sql`i."archivedAt" IS NULL AND NOT i.disabled`
          : q.show === 'disabled'
            ? Prisma.sql`i."archivedAt" IS NULL AND i.disabled`
            : Prisma.sql`i."archivedAt" IS NULL AND NOT EXISTS(SELECT FROM managed_dependents(i.kind,i.id))
          AND (i.kind <> 'task_set' OR (
            NOT EXISTS(SELECT FROM "Task" WHERE "taskSetId"=i.id)
            AND NOT EXISTS(SELECT FROM "TaskSetVersion" WHERE "setId"=i.id)
          ))`;
    return row
      .array()
      .parse(
        await this.db
          .$queryRaw`SELECT i.*,d.channel::text channel, coalesce(e.state IN ('running','paused'),d.enabled,false) running
          FROM managed_item i LEFT JOIN "Deployment" d ON i.kind='deployment' AND i.id=d.id
          LEFT JOIN "Experiment" e ON i.kind='experiment' AND i.id=e.id WHERE i."projectId"=${projectId}::uuid AND ${where} ORDER BY i.kind,i.name,i.id`,
      )
      .filter(
        (r) =>
          scope === 'yes' ||
          (r.ownerId !== null && (scope === 'own') === (r.ownerId === caller.id)),
      );
  }
  @Put(':kind/:itemId/name')
  @Needs('project.view', target)
  rename(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: itemEdit }) input: z.infer<typeof itemEdit>,
  ) {
    return this.update(p, caller, input);
  }
  @Put(':kind/:itemId/availability')
  @Needs('item.archive', target)
  availability(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: itemAvailability }) input: z.infer<typeof itemAvailability>,
  ) {
    return this.update(p, caller, input);
  }
  private update(
    p: Address,
    caller: Caller,
    input: z.infer<typeof itemEdit> | z.infer<typeof itemAvailability>,
  ) {
    return this.db
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${p.projectId}::uuid FOR UPDATE`;
        const item = await lookup(tx, p);
        if (!item) throw new NotFoundException();
        if ('disabled' in input) checkTarget(caller, 'item.archive', accessTarget(item));
        return updateItem(tx, item, caller, input);
      })
      .catch(explainSaveError);
  }
  @Post(':kind/:itemId/archive')
  @Needs('item.archive', target)
  archive(@Param() p: Address, @CurrentCaller() caller: Caller) {
    return this.change(p, caller, 'item_archived');
  }
  @Post(':kind/:itemId/restore')
  @Needs('item.archive', target)
  restore(@Param() p: Address, @CurrentCaller() caller: Caller) {
    return this.change(p, caller, 'item_restored');
  }
  @Delete(':kind/:itemId')
  @Needs('item.delete')
  @HttpCode(204)
  async remove(@Param() p: Address, @CurrentCaller() caller: Caller) {
    try {
      await this.change(p, caller, 'item_deleted');
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2003', 'P2034'].includes(error.code)
      )
        throw new ConflictException(
          'Other work still depends on this item. Refresh the list and check its usage.',
        );
      throw error;
    }
  }
  private change(
    p: Address,
    caller: Caller,
    action: 'item_deleted' | 'item_archived' | 'item_restored',
  ) {
    return this.db.$transaction(
      async (tx) => {
        if (!isId(p.projectId)) throw new NotFoundException();
        await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${p.projectId}::uuid FOR UPDATE`;
        if (p.kind === 'task_set' && isId(p.itemId))
          await tx.$executeRaw`SELECT 1 FROM "TaskSet" WHERE id=${p.itemId}::uuid AND "projectId"=${p.projectId}::uuid FOR UPDATE`;
        const item = await lookup(tx, p);
        if (!item) throw new NotFoundException();
        if (action !== 'item_deleted') {
          checkTarget(caller, 'item.archive', accessTarget(item));
          const libraryKind = libraries[item.kind];
          if (libraryKind) {
            const result = await changeLibraryArchive(
              tx,
              { id: item.id, projectId: item.projectId, kind: libraryKind },
              caller,
              action === 'item_archived',
            );
            return { ...item, ...result };
          }
        }
        await recordActivity(tx, {
          accountId: caller.id,
          action,
          projectId: item.projectId,
          targetKind: item.kind,
          targetId: item.id,
          targetName: item.name,
        });
        if (action === 'item_deleted') return removeItem(tx, item, caller.id);
        return {
          ...item,
          ...(await setArchived(tx, item, action === 'item_archived' ? caller.id : null)),
        };
      },
      // An archive or set change must see writes committed while waiting for locks.
      // Serializable takes its snapshot before that wait.
      {
        isolationLevel:
          action !== 'item_deleted' ||
          p.kind === 'task_set' ||
          p.kind === 'deployment' ||
          Object.hasOwn(libraries, p.kind)
            ? 'ReadCommitted'
            : 'Serializable',
      },
    );
  }
}
