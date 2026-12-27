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
const newSet = members.extend({
  taskIds: members.shape.taskIds.default([]),
  name: z.string().trim().min(1),
});
const publish = z.object({ note: noteSchema });
type Address = { projectId: string; setId: string };
async function checkMembers(db: Database, projectId: string, taskIds: string[]) {
  if (
    (await db.task.count({ where: { projectId, archivedAt: null, id: { in: taskIds } } })) !==
    taskIds.length
  )
    throw new NotFoundException();
}
async function findSet(db: Prisma.TransactionClient, { projectId, setId: id }: Address) {
  const set = isId(id) && (await db.taskSet.findUnique({ where: { id, projectId } }));
  if (!set) throw new NotFoundException();
  return set;
}
async function changes(db: Prisma.TransactionClient, p: Address) {
  const set = await findSet(db, p);
  const active = await db.task.findMany({
    where: { id: { in: set.taskIds }, archivedAt: null },
    select: { id: true },
  });
  const taskIds = set.taskIds.filter((id) => active.some((t) => t.id === id));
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
  const versions = await db.taskVersion.findMany({
    where: { taskId: { in: taskIds } },
    select: { id: true, taskId: true, state: true, validation: { select: { state: true } } },
    orderBy: { number: 'desc' },
  });
  const diff: z.infer<typeof changesSchema> = {
    taskVersionIds: [],
    blocked: [],
    added: [],
    changed: [],
    removed: before.filter((v) => !taskIds.includes(v.taskId)).map((v) => v.id),
    incompleteReviewIds: [],
  };
  for (const taskId of taskIds) {
    const current = versions.find(
      (v) =>
        v.taskId === taskId &&
        (['accepted', 'not_reviewed'].includes(v.state?.state ?? '') ||
          (policy.incompleteReview !== 'block' &&
            v.validation?.state === 'passed' &&
            ['in_review', 'changes_requested'].includes(v.state?.state ?? ''))),
    );
    if (!current) {
      const previous = before.find((v) => v.taskId === taskId);
      if (previous) diff.removed.push(previous.id);
      diff.blocked.push(taskId);
      continue;
    }
    diff.taskVersionIds.push(current.id);
    if (['in_review', 'changes_requested'].includes(current.state?.state ?? ''))
      diff.incompleteReviewIds.push(current.id);
    const old = before.find((v) => v.taskId === taskId);
    if (!old) diff.added.push(current.id);
    else if (old.id !== current.id) diff.changed.push({ from: old.id, to: current.id });
  }
  return { diff, number: (last?.number ?? 0) + 1 };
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
    return (await this.db.taskSet.findMany({ where: { projectId }, orderBy: { name: 'asc' } })).map(
      (s) => ({ ...s, taskIds: s.taskIds.filter((id) => ids.has(id)) }),
    );
  }
  @Post()
  @Needs('task.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @Body({ schema: newSet }) input: z.infer<typeof newSet>,
  ) {
    await checkMembers(this.db, projectId, input.taskIds);
    if (await this.db.taskSet.findFirst({ where: { projectId, name: input.name } }))
      throw new ConflictException();
    return this.db.taskSet.create({ data: { ...input, projectId } });
  }
  @Put(':setId/tasks')
  @Needs('task.edit', projectInAddress)
  async update(@Param() p: Address, @Body({ schema: members }) input: z.infer<typeof members>) {
    await findSet(this.db, p);
    await checkMembers(this.db, p.projectId, input.taskIds);
    return this.db.taskSet.update({ where: { id: p.setId }, data: input });
  }
  @Get(':setId/versions')
  @Needs('task.view', projectInAddress)
  async versions(@Param() p: Address) {
    await findSet(this.db, p);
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
      const { diff, number } = await changes(tx, p);
      const { taskVersionIds, incompleteReviewIds, blocked } = diff;
      if (!taskVersionIds.length)
        throw new ConflictException({
          message: 'At least one task needs a ready version.',
          blocked,
        });
      return tx.taskSetVersion.create({
        data: {
          savedById: caller.id,
          startedFromId:
            (
              await tx.taskSetVersion.findFirst({
                where: { setId: p.setId },
                orderBy: { number: 'desc' },
              })
            )?.id ?? null,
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
