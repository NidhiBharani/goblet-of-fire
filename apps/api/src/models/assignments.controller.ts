import { recordActivity } from '../platform/activity.js';
import { resultsAffected } from '../email/emails.js';
import { BadRequestException, Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { assignSchema, jobSchema, type Assignments, type ModelJob } from './models.schema.js';
import { lockedModel } from './versions.js';

export async function assignment(database: Prisma.TransactionClient, job: ModelJob) {
  const row = await database.modelAssignment.findFirst({
    where: { job },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { modelEntry: { include: { currentVersion: true } } },
  });
  if (!row) return null;
  const {
    modelEntryId,
    savedById,
    createdAt,
    modelEntry: { state, name, currentVersion },
  } = row;
  return {
    job,
    modelEntryId,
    state,
    name,
    family: currentVersion?.family ?? null,
    savedById,
    createdAt: createdAt.toISOString(),
  };
}

@Controller('model-assignments')
export class AssignmentsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  @Needs('model.view')
  async list(): Promise<Assignments> {
    return {
      judge: await assignment(this.database, 'judge'),
      ai_reviewer: await assignment(this.database, 'ai_reviewer'),
      default_model: await assignment(this.database, 'default_model'),
    };
  }

  @Get('families-under-test')
  @Needs('model.view')
  async familiesUnderTest(@CurrentCaller() caller: Caller) {
    const scope = caller.admin ? {} : { projectId: { in: caller.roles.map((r) => r.projectId) } };
    const models = await this.database.modelEntry.findMany({
      where: {
        configVersions: {
          some: {
            runs: {
              some: {
                ...scope,
                experiment: { state: { in: ['running', 'paused'] } },
              },
            },
          },
        },
      },
      select: { currentVersion: { select: { family: true } } },
    });
    return [
      ...new Set(
        models.flatMap(({ currentVersion }) =>
          currentVersion?.family ? [currentVersion.family] : [],
        ),
      ),
    ].sort();
  }

  @Put(':job')
  @Needs('model.assign')
  async assign(
    @Param('job', { schema: jobSchema }) job: ModelJob,
    @Body({ schema: assignSchema }) { modelEntryId, reason }: z.infer<typeof assignSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    if (job === 'judge' && !reason)
      throw new BadRequestException('Give a reason for changing the judge.');
    await this.database.$transaction(async (tx) => {
      const model = await lockedModel(tx, modelEntryId);
      if (model.state !== 'approved') throw new BadRequestException('Choose an approved model.');
      if (job === 'judge') {
        const old = await assignment(tx, job);
        if (old && old.modelEntryId !== modelEntryId)
          await resultsAffected(
            tx,
            {
              runs: {
                some: {
                  trials: { some: { scores: { some: { judgeModelEntryId: old.modelEntryId } } } },
                },
              },
            },
            'The assigned judge has changed.',
          );
      }
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'setting_changed',
        targetKind: 'assignment',
        targetId: model.id,
        targetName: job,
      });
      await tx.modelAssignment.create({
        data: { job, modelEntryId, savedById: caller.id, reason: reason ?? null },
      });
    });
    return assignment(this.database, job);
  }
}
