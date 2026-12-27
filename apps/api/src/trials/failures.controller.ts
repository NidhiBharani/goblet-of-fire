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
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { officialScore } from '../judge/score-versions.js';
import { effectiveResult, resultFields } from './effective-result.js';
import {
  categorySchema,
  diagnosisInput,
  filtersSchema,
  labelInput,
  type Failures,
  type TrialFilters,
} from './failures.schema.js';
import { readRunOrder } from '../experiments/experiment-trials.js';
import { planSchema } from '../experiments/plan.js';

export async function failedTrial(
  db: Prisma.TransactionClient,
  projectId: string,
  id: string,
  correct = false,
) {
  if (!isId(id)) throw new NotFoundException();
  const trial = await db.trial.findUnique({
    where: { id, projectId },
    include: { run: true, taskVersion: true },
  });
  if (!trial) throw new NotFoundException();
  const experiment = trial.run
    ? await db.experiment.findUniqueOrThrow({ where: { id: trial.run.experimentId } })
    : null;
  const official = experiment ? await officialScore(db, experiment.id) : null;
  const { scores, diagnoses, attempts } = await db.trial.findUniqueOrThrow({
    where: { id },
    select: {
      ...resultFields(official?.number ?? 1),
      attempts: { orderBy: { number: 'desc' }, take: 1, select: { ending: true } },
    },
  });
  const score = scores[0],
    previous = diagnoses[0];
  const result = effectiveResult(attempts[0]?.ending, score, previous);
  if (
    !(
      result?.startsWith('failed_') ||
      (correct && previous && result?.startsWith('not_scored_'))
    ) ||
    ['planned', 'queued', 'running', 'cancelled'].includes(trial.state) ||
    (!score && ['completed', 'timed_out'].includes(trial.state))
  )
    throw new ConflictException('Choose a failed trial.');
  return { trial, experiment, previous, score, result };
}

@Controller('projects/:projectId')
export class FailuresController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Put('trials/:trialId/category')
  @Needs('trial.label', projectInAddress)
  async label(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Body({ schema: labelInput }) input: z.infer<typeof labelInput>,
    @CurrentCaller() caller: Caller,
  ) {
    await failedTrial(this.db, projectId, trialId);
    return this.db.failureLabel.create({
      data: {
        trialId,
        ...input,
        note: input.note ?? null,
        source: 'person',
        byId: caller.id,
        evidence: [],
      },
    });
  }

  @Post('trials/:trialId/diagnoses')
  @Needs('trial.label', projectInAddress)
  async diagnose(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Body({ schema: diagnosisInput }) input: z.infer<typeof diagnosisInput>,
    @CurrentCaller() caller: Caller,
  ) {
    if (!isId(trialId)) throw new NotFoundException();
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Experiment" e JOIN "Run" r ON r."experimentId"=e.id JOIN "Trial" t ON t."runId"=r.id WHERE t.id=${trialId}::uuid AND t."projectId"=${projectId}::uuid FOR UPDATE OF e`;
      await tx.$executeRaw`SELECT 1 FROM "Trial" WHERE id=${trialId}::uuid FOR UPDATE`;
      const { trial, experiment, score, previous } = await failedTrial(
        tx,
        projectId,
        trialId,
        true,
      );
      if (
        input.crossCheckId &&
        !(await tx.crossCheck.findFirst({ where: { id: input.crossCheckId, trialId } }))
      )
        throw new NotFoundException();
      return tx.diagnosis.create({
        data: {
          ...input,
          crossCheckId: input.crossCheckId ?? null,
          trialId,
          byId: caller.id,
          number: (previous?.number ?? 0) + 1,
          taskVersionId: score?.taskVersionId ?? trial.taskVersionId,
          afterCompletion:
            !!experiment &&
            (experiment.state === 'completed' || experiment.state.startsWith('cancelled')),
        },
      });
    });
  }

  @Get('experiments/:experimentId/failures')
  @Needs('experiment.view', projectInAddress)
  async failures(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Query({ schema: filtersSchema }) q: TrialFilters,
  ): Promise<Failures> {
    const experiment = isId(id)
      ? await this.db.experiment.findUnique({ where: { id, projectId } })
      : null;
    if (!experiment) throw new NotFoundException();
    const { state } = experiment;
    if (state !== 'completed') return { state, configs: [], rows: [], toClassify: [] };
    const plan = planSchema.parse(experiment.plan);
    const trials = await readRunOrder(this.db, id, { ...q, 'counts-as': 'failed' }, plan);
    const versions = await this.db.configVersion.findMany({
      where: { runs: { some: { experimentId: id } } },
      include: { config: true },
    });
    const configs = versions
      .map((v) => ({
        configVersionId: v.id,
        name: v.config.name,
        baseline: v.id === plan.baselineId,
      }))
      .sort((a, b) => Number(b.baseline) - Number(a.baseline));
    const rows = categorySchema.options.map((category) => {
      const group = trials.filter((t) => t.category === category);
      const count = (id: string | null) => group.filter((t) => t.configVersionId === id).length;
      const base = count(plan.baselineId);
      return {
        category,
        counts: configs.map(({ configVersionId }) => ({
          configVersionId,
          failed: count(configVersionId),
          change: count(configVersionId) - base,
        })),
      };
    });
    return {
      state,
      configs,
      rows,
      toClassify: trials.filter((t) => t.category === 'unknown').map((t) => t.id),
    };
  }
}
