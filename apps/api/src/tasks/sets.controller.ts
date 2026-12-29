import { inUseStates } from '../reviews/labels.js';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { noteSchema, type changesSchema } from './task.schema.js';

const members = z.object({
  taskIds: z.array(z.guid()).refine((ids) => new Set(ids).size === ids.length),
});
const newSet = z.strictObject({
  name: z.string().trim().min(1),
  taskIds: z.array(z.guid()).max(0).default([]),
});
const publish = z.object({
  note: noteSchema,
  taskVersionIds: z.array(z.guid()).optional(),
  incompleteReviewIds: z.array(z.guid()).optional(),
});
type Address = { projectId: string; setId: string };
function sameOrder(a: string[], b: string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
async function findSet(
  db: Prisma.TransactionClient,
  { projectId, setId: id }: Address,
  history = false,
) {
  const set = isId(id) && (await db.taskSet.findUnique({ where: { id, projectId } }));
  if (!set) throw new NotFoundException();
  if (set.archivedAt && !history)
    throw new ConflictException('Restore the archived task set first.');
  return set;
}
async function changes(db: Prisma.TransactionClient, p: Address) {
  const set = await findSet(db, p);
  const last = await db.taskSetVersion.findFirst({
    where: { setId: p.setId },
    orderBy: { number: 'desc' },
  });
  const before = await db.taskVersion.findMany({
    where: { id: { in: last?.taskVersionIds ?? [] } },
    select: { id: true, taskId: true },
  });
  const policy = z
    .object({ incompleteReview: z.enum(['block', 'warn', 'record']).default('block') })
    .parse(await db.project.findUnique({ where: { id: p.projectId } }));
  const eligible: Prisma.TaskVersionWhereInput[] = [{ state: { state: { in: inUseStates } } }];
  if (policy.incompleteReview !== 'block')
    eligible.push({
      state: { state: { in: ['in_review', 'changes_requested'] } },
      validation: { state: 'passed' },
    });
  const active = await db.task.findMany({
    where: { projectId: p.projectId, taskSetId: set.id, archivedAt: null, disabled: false },
    select: {
      id: true,
      versions: {
        where: { OR: eligible },
        orderBy: { number: 'desc' },
        take: 1,
        select: { id: true, state: { select: { state: true } } },
      },
    },
  });
  const versions = new Map(active.map((t) => [t.id, t.versions[0]]));
  const previous = new Map(before.map((v) => [v.taskId, v.id]));
  const diff: z.infer<typeof changesSchema> = {
    taskVersionIds: [],
    blocked: [],
    reordered: false,
    added: [],
    changed: [],
    removed: before.filter((v) => !versions.get(v.taskId)).map((v) => v.id),
    incompleteReviewIds: [],
  };
  for (const taskId of set.taskIds) {
    if (!versions.has(taskId)) continue;
    const current = versions.get(taskId);
    if (!current) {
      diff.blocked.push(taskId);
      continue;
    }
    diff.taskVersionIds.push(current.id);
    if (['in_review', 'changes_requested'].includes(current.state?.state ?? ''))
      diff.incompleteReviewIds.push(current.id);
    const old = previous.get(taskId);
    if (!old) diff.added.push(current.id);
    else if (old !== current.id) diff.changed.push({ from: old, to: current.id });
  }
  if (last && !diff.added.length && !diff.removed.length && !diff.changed.length)
    diff.reordered = !sameOrder(last.taskVersionIds, diff.taskVersionIds);
  return { diff, number: (last?.number ?? 0) + 1, startedFromId: last?.id ?? null };
}
@Controller('projects/:projectId/task-sets')
export class SetsController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @Needs('task.view', projectInAddress)
  async list(@Param('projectId') projectId: string) {
    const tasks = await this.db.task.findMany({
      where: { projectId, archivedAt: null },
      select: { id: true },
    });
    const ids = new Set(tasks.map((t) => t.id));
    return (
      await this.db.taskSet.findMany({
        where: { projectId, archivedAt: null },
        orderBy: { name: 'asc' },
      })
    ).map((s) => ({ ...s, taskIds: s.taskIds.filter((id) => ids.has(id)) }));
  }
  @Post()
  @Needs('task.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @Body({ schema: newSet }) input: z.infer<typeof newSet>,
  ) {
    if (await this.db.taskSet.findFirst({ where: { projectId, name: input.name } }))
      throw new ConflictException();
    return this.db.taskSet.create({ data: { ...input, projectId } });
  }
  @Put(':setId/tasks')
  @Needs('task.edit', projectInAddress)
  async update(@Param() p: Address, @Body({ schema: members }) input: z.infer<typeof members>) {
    if (!isId(p.setId)) throw new NotFoundException();
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "TaskSet" WHERE id=${p.setId}::uuid FOR UPDATE`;
      const set = await findSet(tx, p);
      const tasks = await tx.task.findMany({
        where: { taskSetId: p.setId, projectId: p.projectId, archivedAt: null },
        select: { id: true },
      });
      const active = new Set(tasks.map((t) => t.id));
      if (input.taskIds.length !== active.size || input.taskIds.some((id) => !active.has(id)))
        throw new ConflictException('Include every active task in this set exactly once.');
      // Archived tasks keep their place for a future restore.
      let index = 0;
      const taskIds = set.taskIds.map((id) =>
        active.has(id) ? (input.taskIds[index++] ?? id) : id,
      );
      await tx.taskSet.update({ where: { id: set.id }, data: { taskIds } });
      return { ...set, taskIds: input.taskIds };
    });
  }
  @Get(':setId/versions')
  @Needs('task.view', projectInAddress)
  async versions(@Param() p: Address) {
    await findSet(this.db, p, true);
    return this.db.taskSetVersion.findMany({
      where: { setId: p.setId },
      orderBy: { number: 'desc' },
    });
  }
  @Get(':setId/changes')
  @Needs('task.view', projectInAddress)
  async preview(@Param() p: Address) {
    return (await changes(this.db, p)).diff;
  }
  @Post(':setId/versions')
  @Needs('task.publish', projectInAddress)
  async publish(
    @CurrentCaller() caller: Caller,
    @Param() p: Address,
    @Body({ schema: publish }) input: z.infer<typeof publish>,
  ) {
    if (!isId(p.setId)) throw new NotFoundException();
    return this.db.$transaction(async (tx) => {
      // Deletion checks published membership under the same project lock.
      await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${p.projectId}::uuid FOR UPDATE`;
      await tx.$executeRaw`SELECT 1 FROM "TaskSet" WHERE id=${p.setId}::uuid FOR UPDATE`;
      if ((await findSet(tx, p)).disabled)
        throw new ConflictException('Enable this task set before publishing.');
      const { diff, number, startedFromId } = await changes(tx, p);
      const { taskVersionIds, incompleteReviewIds, blocked } = diff;
      if (
        (input.taskVersionIds && !sameOrder(input.taskVersionIds, taskVersionIds)) ||
        (input.incompleteReviewIds && !sameOrder(input.incompleteReviewIds, incompleteReviewIds))
      )
        throw new ConflictException(
          'The set changed. Review the new publication order before publishing.',
        );
      if (!taskVersionIds.length)
        throw new ConflictException({
          message: 'At least one task needs a ready version.',
          blocked,
        });
      return tx.taskSetVersion.create({
        data: {
          savedById: caller.id,
          startedFromId,
          setId: p.setId,
          number,
          note: input.note,
          taskVersionIds,
          incompleteReviewIds,
        },
      });
    });
  }
}
