import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  parseTrialOutput,
  isSubmittedMark,
  isJudgeTurn,
  type JudgeTurn,
  type SubmittedMark,
} from '@goblet/contracts';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { experimentInAddress } from '../experiments/experiments.controller.js';
import { planSchema } from '../experiments/plan.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { judgeEvidence } from './assessments.js';
import { versionContent } from '../tasks/task.schema.js';
import { availableTask, readContent } from '../tasks/versions.js';
import { typedText } from '../typed-text.js';
import { changesSchema, excludedSchema } from './judge.schema.js';
import { publicEvidence, verifyOracle } from './oracle-marks.js';
import { requireReleased, scoringTasks } from './score-versions.js';

const address = z.object({ projectId: z.guid(), experimentId: z.guid() });
const scoreAddress = address.extend({ scoreId: z.guid() });
const target = scoreAddress.extend({ assessmentId: z.guid() });
const newScore = z.strictObject({
  reason: typedText.min(1).max(2000),
  changes: changesSchema.default([]),
  excluded: excludedSchema.default([]),
});
const submission = z.strictObject({ marks: z.array(z.custom<SubmittedMark>(isSubmittedMark)) });
const example = submission.extend({
  step: z.int().positive().nullable(),
  trajectory: z.array(z.custom<JudgeTurn>(isJudgeTurn)).min(1),
});
const page = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});
const path = 'experiments/:experimentId/oracle-scores';
const pendingScore = { oracle: true, OR: [{ number: 1 }, { state: 'awaiting_marks' }] };
const activeTrial = { state: { not: 'cancelled' as const } };

@Controller('projects/:projectId')
export class OracleGradesController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /** A user-supplied reply is a rubric exercise. It cannot contribute a trial result. */
  @Post('task-versions/:versionId/oracle-grade')
  @Needs('rubric.view', projectInAddress)
  async exercise(
    @Param({ schema: z.object({ projectId: z.guid(), versionId: z.guid() }) })
    p: { projectId: string; versionId: string },
    @Body({ schema: example }) input: z.infer<typeof example>,
  ) {
    const version = await this.db.taskVersion.findFirst({
      where: { id: p.versionId, task: availableTask(p.projectId) },
    });
    if (!version) throw new NotFoundException('Task version not found.');
    const content = readContent(version);
    const { step, trajectory, marks } = input;
    const rule = step === null ? content : content.steps[step - 1];
    if (!rule?.criteria.length)
      throw new BadRequestException('Select a step or task with a rubric.');
    const last = trajectory.at(-1);
    if (
      !last ||
      trajectory.length !== (step ?? content.steps.length) ||
      trajectory.some(
        (turn, i) =>
          turn.prompt !== content.steps[i]?.prompt || turn.session !== content.steps[i].session,
      )
    )
      throw new BadRequestException(
        'Supply the saved prompts and sessions through the selected step in order.',
      );
    return verifyOracle(
      this.settings.gradingUrl,
      {
        scope: step === null ? 'task' : 'step',
        trajectory,
        reply: last.reply,
        files: last.files,
        criteria: rule.criteria,
        pass_mark: rule.passMark,
      },
      marks,
    );
  }

  @Post(path)
  @Needs('score.regrade', experimentInAddress)
  async start(
    @Param({ schema: address }) p: z.infer<typeof address>,
    @Body({ schema: newScore }) input: z.infer<typeof newScore>,
  ) {
    const { experimentId, projectId } = p;
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Experiment" WHERE id=${experimentId}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
      const experiment = await tx.experiment.findUnique({
        where: { id: experimentId, projectId },
        select: { state: true, plan: true, results: { select: { experimentId: true } } },
      });
      if (!experiment) throw new NotFoundException();
      if (!experiment.results || !['completed', 'cancelled'].includes(experiment.state))
        throw new ConflictException('Wait for original results.');
      const selected = await scoringTasks(tx, planSchema.parse(experiment.plan), input);
      await requireReleased(tx, input.changes);
      if (
        ![...selected.values()].some((v) => {
          const content = readContent(v);
          return [...content.steps, content].some((a) => a.criteria.length);
        })
      )
        throw new ConflictException('Select at least one task with a rubric.');
      const last = await tx.scoreVersion.aggregate({
        where: { experimentId },
        _max: { number: true },
      });
      return tx.scoreVersion.create({
        data: {
          ...input,
          experimentId,
          number: (last._max.number ?? 1) + 1,
          state: 'waiting',
          oracle: true,
          limitations: [
            'An external Oracle supplied the marks. Goblet verified the evidence and computed the scores. The external model identity and calibration are unverified.',
          ],
        },
        select: { id: true, number: true, state: true },
      });
    });
  }

  @Get(path + '/:scoreId')
  @Needs('score.regrade', experimentInAddress)
  async pending(
    @Param({ schema: scoreAddress }) p: z.infer<typeof scoreAddress>,
    @Query({ schema: page }) q: z.infer<typeof page>,
  ) {
    const { scoreId, experimentId, projectId } = p;
    const exp = await this.db.experiment.findUnique({
      where: { id: experimentId, projectId },
      select: { id: true, state: true, results: { select: { experimentId: true } } },
    });
    if (!exp) throw new NotFoundException();
    const score = await this.db.scoreVersion.findFirst({
      where: { id: scoreId, experimentId, oracle: true },
      select: { state: true, number: true, error: true, official: true },
    });
    if (!score) throw new NotFoundException();
    const where = { scoreVersionId: scoreId, submittedAt: null, trial: activeTrial };
    const original = score.number === 1;
    const pending = await this.db.oracleAssessment.count({ where });
    const waiting = original ? pending > 0 : score.state === 'awaiting_marks';
    return {
      ...score,
      state: original
        ? waiting
          ? 'awaiting_marks'
          : exp.state === 'cancelled'
            ? 'cancelled'
            : exp.results
              ? 'completed'
              : 'running'
        : score.state,
      pending: waiting ? pending : 0,
      assessments: waiting
        ? await this.db.oracleAssessment.findMany({
            where,
            orderBy: { id: 'asc' },
            take: q.limit,
            skip: q.offset,
            select: { id: true, position: true },
          })
        : [],
    };
  }

  @Get(path + '/:scoreId/:assessmentId')
  @Needs('score.regrade', experimentInAddress)
  async read(@Param({ schema: target }) p: z.infer<typeof target>) {
    const { evidence } = await this.lookup(p);
    return publicEvidence(evidence);
  }

  private async lookup({ projectId, experimentId, scoreId, assessmentId }: z.infer<typeof target>) {
    const found = await this.db.oracleAssessment.findFirst({
      where: {
        id: assessmentId,
        scoreVersionId: scoreId,
        scoreVersion: { ...pendingScore, experimentId },
        trial: { ...activeTrial, projectId, run: { experimentId } },
        submittedAt: null,
      },
      select: {
        evidence: true,
        position: true,
        trial: {
          select: {
            taskVersion: true,
            attempts: { orderBy: { number: 'desc' }, take: 1, select: { output: true } },
          },
        },
      },
    });
    const output = found?.trial.attempts[0]?.output;
    if (!found || !output) throw new NotFoundException('No pending assessment.');
    const { through, criteria, pass_mark } = z
      .object({
        through: z.int().positive(),
        criteria: versionContent.shape.criteria,
        pass_mark: z.number(),
      })
      .parse(found.evidence);
    const steps = parseTrialOutput(output).steps?.slice(0, through);
    if (steps?.length !== through)
      throw new ConflictException('The saved trial evidence is incomplete.');
    const evidence = judgeEvidence(
      readContent(found.trial.taskVersion),
      steps,
      found.position || null,
    );
    if (!evidence) throw new ConflictException('The saved trial evidence is incomplete.');
    return { evidence: { ...evidence, criteria, pass_mark } };
  }

  @Post(path + '/:scoreId/:assessmentId')
  @Needs('score.regrade', experimentInAddress)
  async submit(
    @Param({ schema: target }) p: z.infer<typeof target>,
    @Body({ schema: submission }) input: z.infer<typeof submission>,
    @CurrentCaller() caller: Caller,
  ) {
    const work = await this.lookup(p);
    const rubric = await verifyOracle(this.settings.gradingUrl, work.evidence, input.marks);
    const { scoreId, assessmentId } = p;
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "ScoreVersion" WHERE id=${scoreId}::uuid FOR UPDATE`;
      const saved = await tx.oracleAssessment.updateMany({
        where: {
          id: assessmentId,
          submittedAt: null,
          scoreVersion: pendingScore,
          trial: activeTrial,
        },
        data: { rubric: toJson(rubric), submittedAt: new Date(), submittedById: caller.id },
      });
      if (!saved.count) throw new ConflictException('Marks already submitted.');
      const pending = await tx.oracleAssessment.count({
        where: { scoreVersionId: scoreId, submittedAt: null },
      });
      if (!pending)
        await tx.scoreVersion.updateMany({
          where: { id: scoreId, number: { gt: 1 }, state: 'awaiting_marks' },
          data: { state: 'waiting' },
        });
      return { rubric, pending };
    });
  }
}
