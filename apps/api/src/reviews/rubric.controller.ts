import { Prisma } from '../generated/prisma/client.js';
import { platformCost } from '../experiments/priced-calls.js';
import { admitSpend } from '../experiments/project-budget.js';
import {
  Body,
  Controller,
  Get,
  Post,
  Param,
  Query,
  Inject,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { parseTrialOutput } from '@goblet/contracts';
import type { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { contentHash } from '../content-hash.js';
import { Database } from '../database/database.js';
import { DEFAULT_TRIAL_AVERAGES } from '../experiments/estimate.js';
import { resolveConfig } from '../configs/resolve-config.js';
import { isId } from '../is-id.js';
import { rubrics } from '../judge/assessments.js';
import { judgeChoice, judgingCost, requireJudge } from '../judge/judge-choice.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { rubricAt } from '../tasks/reference.js';
import { readContent } from '../tasks/versions.js';
import { Trials } from '../trials/trials.js';
import { rubricProblems } from './checks.js';
import { consistencySchema } from './label.schema.js';
import {
  uploads,
  replyQuery,
  selection,
  pilot,
  confirm,
  marks,
  type ReplyCollection,
  type RubricTestAnswer,
  type PilotEstimate,
  type PilotStarted,
} from './rubric.schema.js';

type Task = { projectId: string; taskId: string };
type Version = { projectId: string; versionId: string };
const startTest = selection.extend(confirm.shape);
const startPilot = pilot.extend(confirm.shape);

@Controller('projects/:projectId')
export class RubricController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Trials) private readonly trials: Trials,
  ) {}
  private async task({ projectId, taskId: id }: Task) {
    if (!isId(id) || !(await this.db.task.findUnique({ where: { id, projectId } })))
      throw new NotFoundException();
  }
  private async version({ projectId, versionId: id }: Version) {
    const v =
      isId(id) && (await this.db.taskVersion.findFirst({ where: { id, task: { projectId } } }));
    if (!v) throw new NotFoundException();
    return v;
  }
  @Get('tasks/:taskId/test-replies')
  @Needs('rubric.edit', projectInAddress)
  async replies(
    @Param() p: Task,
    @Query({ schema: replyQuery }) { step }: z.infer<typeof replyQuery>,
  ): Promise<ReplyCollection> {
    await this.task(p);
    const pilots = await this.db.trial.findMany({
      where: { pilot: true, taskVersion: { taskId: p.taskId } },
      select: {
        id: true,
        taskVersionId: true,
        state: true,
        attempts: { select: { output: true }, orderBy: { number: 'desc' }, take: 1 },
      },
    });
    return {
      replies: await this.db.testReply.findMany({
        where: { taskId: p.taskId, step: step ?? null },
        orderBy: { id: 'asc' },
      }),
      pilots: pilots.map((t) => {
        const stored = t.attempts[0]?.output;
        const output = stored ? parseTrialOutput(stored) : null;
        const answer = step ? output?.steps?.find((s) => s.position === step) : output;
        return {
          id: t.id,
          versionId: t.taskVersionId,
          state: t.state,
          reply: answer?.final_answer ?? null,
        };
      }),
    };
  }
  @Post('tasks/:taskId/test-replies')
  @Needs('rubric.edit', projectInAddress)
  async upload(@Param() p: Task, @Body({ schema: uploads }) input: z.infer<typeof uploads>) {
    const { pilots, replies } = await this.replies(p, input);
    const scope = { taskId: p.taskId, step: input.step ?? null };
    const used = new Set(replies.map((r) => r.trialId));
    const data = input.replies.map((r) => {
      if ('reply' in r) return { ...scope, ...r };
      const reply = pilots.find((t) => t.id === r.trialId)?.reply;
      if (!reply?.trim() || used.has(r.trialId))
        throw new BadRequestException('Choose a new pilot reply from this task.');
      used.add(r.trialId);
      return { ...scope, ...r, reply };
    });
    await this.db.testReply.createMany({ data });
    return this.replies(p, input);
  }
  private async prepare(p: Version, input: z.infer<typeof selection>) {
    const v = await this.version(p);
    if (!rubricAt(readContent(v), input.step)) throw new BadRequestException('Give a rubric.');
    const replies = await this.db.testReply.findMany({
      where: {
        taskId: v.taskId,
        step: input.step ?? null,
        ...(input.replyIds ? { id: { in: input.replyIds } } : {}),
      },
      orderBy: { id: 'asc' },
    });
    if (input.replyIds && replies.length !== input.replyIds.length)
      throw new BadRequestException('Choose distinct replies for this assessment.');
    if (replies.length < 5)
      throw new BadRequestException(
        'Choose at least five replies, including good and bad replies.',
      );
    if (replies.every((r) => r.good)) throw new BadRequestException('Add bad replies.');
    if (replies.every((r) => !r.good)) throw new BadRequestException('Add good replies.');
    const judge = requireJudge(await judgeChoice(this.db), false);
    const estimate = judgingCost(judge, replies.length * 3);
    const replyIds = replies.map((r) => r.id);
    const estimateId = contentHash({
      estimate,
      replyIds,
      versionId: p.versionId,
      step: input.step ?? null,
    });
    return {
      replyIds,
      judge,
      estimate: { ...estimate, estimateId, judgeCalibrated: judge.eligible },
    };
  }
  @Post('task-versions/:versionId/rubric-tests/estimate')
  @Needs('rubric.edit', projectInAddress)
  async estimate(
    @Param() p: Version,
    @Body({ schema: selection }) input: z.infer<typeof selection>,
  ) {
    return (await this.prepare(p, input)).estimate;
  }
  @Post('task-versions/:versionId/rubric-tests')
  @Needs('rubric.edit', projectInAddress)
  async run(@Param() p: Version, @Body({ schema: startTest }) input: z.infer<typeof startTest>) {
    const { replyIds, judge, estimate } = await this.prepare(p, input);
    if (estimate.estimateId !== input.estimateId)
      throw new ConflictException('Review the new cost first.');
    await admitSpend(this.db, p.projectId);
    return this.db.rubricTest.create({
      data: {
        versionId: p.versionId,
        step: input.step ?? null,
        modelEntryId: judge.modelEntryId,
        replyIds,
      },
      select: { id: true, state: true },
    });
  }
  @Get('task-versions/:versionId/rubric-tests')
  @Needs('rubric.edit', projectInAddress)
  async tests(@Param() p: Version): Promise<RubricTestAnswer[]> {
    const c = readContent(await this.version(p));
    const jobs = await this.db.rubricTest.findMany({
      where: { versionId: p.versionId },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(
      jobs.map(async (job) => {
        const results = marks.parse(job.results);
        const { usd: costUsd } = await platformCost(this.db, Prisma.sql`"workId"=${job.id}::uuid`);
        const warnings = rubricProblems(rubricAt(c, job.step) ?? c);
        if (job.state === 'completed' && results.every((r) => r.rubric.passed))
          warnings.push('No reply failed this rubric.');
        return {
          ...job,
          createdAt: job.createdAt.toISOString(),
          costUsd,
          results,
          warnings,
          judgeCalibrated: results.length > 0 && results.every((r) => r.judgeCalibrated),
          consistency: consistencySchema.nullable().parse(job.consistency),
        };
      }),
    );
  }
  @Post('task-versions/:versionId/pilot-trials/estimate')
  @Needs('rubric.edit', projectInAddress)
  async pilotEstimate(
    @Param() p: Version,
    @Body({ schema: pilot })
    { modelConfigVersionId, harnessConfigVersionId, count }: z.infer<typeof pilot>,
  ): Promise<PilotEstimate> {
    const v = await this.version(p);
    const pair = { modelConfigVersionId, harnessConfigVersionId };
    const config = await this.db.$transaction((tx) => resolveConfig(tx, p.projectId, pair));
    const price = await this.db.modelEntryVersion.findUniqueOrThrow({
      where: { id: config.modelEntryVersionId },
    });
    const { inputTokens, outputTokens } = DEFAULT_TRIAL_AVERAGES;
    const content = readContent(v);
    const rubricCount = rubrics(content).length;
    const judge = rubricCount ? await judgeChoice(this.db) : null;
    const grading = judge?.eligible ? judgingCost(judge, count * rubricCount).costUsd : 0;
    const costUsd =
      price.inputPricePerMillion && price.outputPricePerMillion && grading !== null
        ? grading +
          (count *
            (inputTokens * price.inputPricePerMillion.toNumber() +
              outputTokens * price.outputPricePerMillion.toNumber())) /
            1000000
        : null;
    return {
      count,
      ...pair,
      costUsd,
      estimateId: contentHash({ versionId: p.versionId, pair, count, costUsd }),
    };
  }
  @Post('task-versions/:versionId/pilot-trials')
  @Needs('rubric.edit', projectInAddress)
  async start(
    @Param() p: Version,
    @CurrentCaller() caller: Caller,
    @Body({ schema: startPilot }) input: z.infer<typeof startPilot>,
  ): Promise<PilotStarted> {
    const estimate = await this.pilotEstimate(p, input);
    if (input.estimateId !== estimate.estimateId)
      throw new ConflictException('Review the new pilot cost first.');
    const started: PilotStarted = [];
    for (let i = 0; i < input.count; i++) {
      const { id } = await this.trials.start(
        p.projectId,
        {
          modelConfigVersionId: input.modelConfigVersionId,
          harnessConfigVersionId: input.harnessConfigVersionId,
          taskVersionId: p.versionId,
        },
        caller.id,
        true,
      );
      started.push({ id, pilot: true });
    }
    return started;
  }
}
