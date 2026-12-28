import {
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
import { Database } from '../database/database.js';
import { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { recordActivity } from './activity.js';
import { removeItem } from './delete.js';
import { itemAnswer, itemKind, itemQuery, type ItemAnswer } from './platform.schema.js';

type Address = { projectId: string; kind: string; itemId: string };
const row = itemAnswer
  .extend({ archivedAt: z.date().nullable() })
  .transform((r) => ({ ...r, archivedAt: r.archivedAt?.toISOString() ?? null }));
async function lookup(tx: Tx, { projectId, kind, itemId }: Partial<Address>) {
  if (!isId(projectId) || !isId(itemId) || !itemKind.safeParse(kind).success) return;
  return row
    .array()
    .parse(
      await tx.$queryRaw`SELECT * FROM platform_item WHERE "projectId"=${projectId}::uuid AND kind=${kind} AND id=${itemId}::uuid`,
    )[0];
}
const target: FindTarget = (p, db) => lookup(db, p);
async function setArchived(
  tx: Tx,
  { kind, id, projectId }: ItemAnswer,
  archivedById: string | null,
) {
  const data = { archivedById, archivedAt: archivedById ? new Date() : null };
  const update = { where: { id }, data };
  switch (kind) {
    case 'config':
      if (archivedById) {
        const active = await tx.deployment.findFirst({
          where: { projectId, enabled: true, configVersion: { configId: id } },
        });
        if (active)
          throw new ConflictException(
            'Disable or switch ' + active.name + ' before archiving this config.',
          );
        const live = await tx.$queryRaw<{ name: string }[]>`
        SELECT a.name FROM "Agent" a
        JOIN LATERAL (SELECT "configVersionId" FROM "LiveConfig" WHERE "agentId"=a.id ORDER BY id DESC LIMIT 1) l ON true
        JOIN "ConfigVersion" v ON v.id=l."configVersionId" WHERE a."projectId"=${projectId}::uuid AND v."configId"=${id}::uuid
        AND NOT EXISTS (SELECT FROM "Deployment" d WHERE d."legacyAgentId"=a.id) ORDER BY a.name`;
        if (live.length)
          throw new ConflictException(
            'Make another config live for ' +
              live.map((a) => a.name).join(', ') +
              ' before archiving this config.',
          );
      }
      await tx.config.update(update);
      break;
    case 'agent':
      await tx.agent.update(update);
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
        ? Prisma.sql`"archivedAt" IS NOT NULL`
        : Prisma.sql`"archivedAt" IS NULL AND NOT EXISTS(SELECT FROM item_dependents(i.kind,i.id))
          AND (i.kind <> 'task_set' OR (
            NOT EXISTS(SELECT FROM "Task" WHERE "taskSetId"=i.id)
            AND NOT EXISTS(SELECT FROM "TaskSetVersion" WHERE "setId"=i.id)
          ))`;
    return row
      .array()
      .parse(
        await this.db
          .$queryRaw`SELECT * FROM platform_item i WHERE "projectId"=${projectId}::uuid AND ${where} ORDER BY kind,name,id`,
      )
      .filter((r) => scope === 'yes' || (scope === 'own') === (r.ownerId === caller.id));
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
    await this.change(p, caller, 'item_deleted');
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
        if (action !== 'item_deleted') checkTarget(caller, 'item.archive', item);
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
      // A set or config change must see writes committed while waiting for locks.
      // Serializable takes its snapshot before that wait.
      {
        isolationLevel:
          p.kind === 'task_set' ||
          (p.kind === 'task' && action !== 'item_deleted') ||
          (p.kind === 'config' && action === 'item_archived')
            ? 'ReadCommitted'
            : 'Serializable',
      },
    );
  }
}
