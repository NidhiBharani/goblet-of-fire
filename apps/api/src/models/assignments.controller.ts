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

  @Put(':job')
  @Needs('model.assign')
  async assign(
    @Param('job', { schema: jobSchema }) job: ModelJob,
    @Body({ schema: assignSchema }) { modelEntryId }: z.infer<typeof assignSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    await this.database.$transaction(async (tx) => {
      const model = await lockedModel(tx, modelEntryId);
      if (model.state !== 'approved') throw new BadRequestException('Choose an approved model.');
      await tx.modelAssignment.create({ data: { job, modelEntryId, savedById: caller.id } });
    });
    return assignment(this.database, job);
  }
}
