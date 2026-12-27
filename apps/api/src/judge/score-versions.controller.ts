import { RecordedPages } from '../platform/demo.js';
import { admitSpend } from '../experiments/project-budget.js';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { parseComparisonResult, isGradeResult } from '@goblet/contracts';
import { z } from 'zod';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { experimentInAddress } from '../experiments/experiments.controller.js';
import { labels } from '../reviews/labels.js';
import { prepare, requireReleased, storedResults } from './score-versions.js';
import {
  changesSchema,
  excludedSchema,
  rescoreSchema,
  type Rescore,
  type ScoreVersionAnswer,
} from './judge.schema.js';

const address = z.object({ projectId: z.guid(), experimentId: z.guid() });
type Address = z.infer<typeof address>;
@Controller('projects/:projectId/experiments/:experimentId/score-versions')
export class ScoreVersionsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @RecordedPages()
  @Get()
  @Needs('experiment.view', experimentInAddress)
  async list(
    @Param({ schema: address }) { projectId, experimentId }: Address,
  ): Promise<ScoreVersionAnswer[]> {
    const experiment = await this.db.experiment.findFirst({
      where: { id: experimentId, projectId },
      select: { results: true, taskReviews: true },
    });
    if (!experiment) throw new NotFoundException();
    const versions = await this.db.scoreVersion.findMany({
      where: { experimentId },
      orderBy: { number: 'asc' },
    });
    return Promise.all(
      versions.map(async (v) => {
        const r =
          v.number === 1 ? experiment.results : v.results ? storedResults.parse(v.results) : null;
        const scores = r
          ? await this.db.trialScore.findMany({
              where: { scoreVersionId: v.id },
              orderBy: { trialId: 'asc' },
            })
          : [];
        const reviews = await labels(
          this.db,
          [...new Set(scores.map((s) => s.taskVersionId))],
          experiment.taskReviews,
        );
        const reviewFor = (versionId: string) => {
          const review = reviews.find((r) => r.taskVersionId === versionId)?.review;
          if (!review) throw new Error('Missing task version.');
          return review;
        };
        return {
          ...v,
          changes: changesSchema.parse(v.changes),
          excluded: excludedSchema.parse(v.excluded),
          results: r
            ? {
                awaitingDiagnosis: r.awaitingDiagnosis,
                countedAsFailures: parseComparisonResult(r.countedAsFailures),
                leftOut: parseComparisonResult(r.leftOut),
              }
            : null,
          scores: scores.map(
            ({ trialId, taskVersionId, ending, reason, judgeModelEntryId, realModel, grade }) => ({
              trialId,
              review: reviewFor(taskVersionId),
              taskVersionId,
              ending,
              reason,
              judgeModelEntryId,
              realModel,
              score: isGradeResult(grade) ? grade.score : null,
            }),
          ),
        };
      }),
    );
  }

  @Post('estimate')
  @Needs('score.regrade', experimentInAddress)
  async estimate(
    @Param({ schema: address }) p: Address,
    @Body({
      schema: rescoreSchema.extend({ reason: rescoreSchema.shape.reason.default('Estimate') }),
    })
    input: Rescore,
  ) {
    return (await prepare(this.db, p.projectId, p.experimentId, input)).estimate;
  }

  @Post()
  @Needs('score.regrade', experimentInAddress)
  async start(
    @Param({ schema: address }) { projectId, experimentId }: Address,
    @Body({ schema: rescoreSchema }) input: Rescore,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Experiment" WHERE id=${experimentId}::uuid FOR UPDATE`;
      const { judge, limitations, estimate } = await prepare(tx, projectId, experimentId, input);
      if (estimate.calls) await admitSpend(tx, projectId);
      const last = await tx.scoreVersion.aggregate({
        where: { experimentId },
        _max: { number: true },
      });
      return tx.scoreVersion.create({
        data: {
          ...input,
          experimentId,
          number: (last._max.number ?? 1) + 1,
          judgeModelEntryId: judge?.modelEntryId ?? null,
          realModel: judge?.realModel ?? null,
          limitations,
          state: 'waiting',
        },
        select: { id: true, number: true, state: true },
      });
    });
  }

  @Post(':number/official')
  @Needs('score.regrade', experimentInAddress)
  async official(
    @Param({ schema: address }) { projectId, experimentId }: Address,
    @Param('number', { schema: z.coerce.number().int().positive() }) number: number,
  ) {
    return this.db.$transaction(async (tx) => {
      const found = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Experiment" WHERE id=${experimentId}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
      if (!found.length) throw new NotFoundException();
      const target = await tx.scoreVersion.findFirst({ where: { experimentId, number } });
      if (!target) throw new NotFoundException();
      if (target.state !== 'completed' || (number !== 1 && !target.results))
        throw new ConflictException('Only a completed score version can be official.');
      await requireReleased(tx, target.changes);
      await tx.scoreVersion.updateMany({
        where: { experimentId, official: true },
        data: { official: false },
      });
      return tx.scoreVersion.update({
        where: { id: target.id },
        data: { official: true },
        select: { number: true, official: true },
      });
    });
  }
}
