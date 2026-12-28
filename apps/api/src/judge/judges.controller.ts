import { references } from '../tasks/reference.js';
import { Prisma } from '../generated/prisma/client.js';
import { platformCost } from '../experiments/priced-calls.js';
import { isDeepStrictEqual } from 'node:util';
import { admitSpend } from '../experiments/project-budget.js';
import { startCalibrationSchema, type StartCalibration } from './judge.schema.js';
import { rubricProblems } from '../reviews/checks.js';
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
  Put,
} from '@nestjs/common';
import { parseJudgeAgreementResult } from '@goblet/contracts';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { SETTINGS, type Settings } from '../settings.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { versionContent } from '../tasks/task.schema.js';
import { readContent } from '../tasks/versions.js';
import { currentJudge, judgeChoice, judgingCost, requireJudge } from './judge-choice.js';
import {
  labelSchema,
  trySchema,
  type CalibrationReply,
  type JudgeAnswer,
  type RubricTry,
} from './judge.schema.js';
import { mark } from './mark.js';
import { replies } from './replies.js';

@Controller()
export class JudgesController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  @Get('calibration-replies')
  @Needs('model.assign')
  async replies(): Promise<CalibrationReply[]> {
    const labels = await this.db.calibrationLabel.findMany();
    return replies.map((r) => ({
      ...r,
      labels: labelSchema
        .nullable()
        .parse(labels.find((l) => l.number === r.number)?.labels ?? null),
    }));
  }

  @Put('calibration-replies/:number/labels')
  @Needs('model.assign')
  async label(
    @Param('number', { schema: z.coerce.number().int().min(1).max(30) }) number: number,
    @Body({ schema: labelSchema }) labels: z.infer<typeof labelSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    const data = { labels, accountId: caller.id };
    const saved = await this.db.calibrationLabel.createMany({
      data: [{ number, ...data }],
      skipDuplicates: true,
    });
    if (!saved.count) {
      const current = await this.db.calibrationLabel.findUniqueOrThrow({ where: { number } });
      if (!isDeepStrictEqual(labelSchema.parse(current.labels), labels))
        throw new ConflictException('The original labels are final.');
    }
    return { number, labels };
  }

  @Get('judges')
  @Needs('model.view')
  async list(): Promise<JudgeAnswer[]> {
    const entries = await this.db.modelEntry.findMany({
      where: { state: 'approved', currentVersionId: { not: null } },
      orderBy: { name: 'asc' },
    });
    return Promise.all(entries.map((e) => this.read(e.id)));
  }

  @Get('judges/:modelEntryId')
  @Needs('model.view')
  async read(@Param('modelEntryId', { schema: z.guid() }) id: string): Promise<JudgeAnswer> {
    const judge = await judgeChoice(this.db, id);
    if (!judge) throw new NotFoundException();
    const jobs = await this.db.judgeCalibration.findMany({
      where: { modelEntryId: id },
      orderBy: { createdAt: 'desc' },
    });
    const assigned = (await currentJudge(this.db))?.modelEntryId === id;
    return {
      ...judge,
      assigned,
      calibrations: await Promise.all(
        jobs.map(async ({ id, state, realModel, createdAt, error, figures, marks }) => {
          const { usd: costUsd } = await platformCost(this.db, Prisma.sql`"workId"=${id}::uuid`);
          return {
            id,
            state,
            realModel,
            error,
            createdAt: createdAt.toISOString(),
            figures: figures ? parseJudgeAgreementResult(figures) : null,
            completed: z.array(z.unknown()).parse(marks).length,
            costUsd,
          };
        }),
      ),
    };
  }

  @Post('judges/:modelEntryId/calibrations/estimate')
  @Needs('model.assign')
  async estimate(@Param('modelEntryId', { schema: z.guid() }) id: string) {
    return judgingCost(
      requireJudge(await judgeChoice(this.db, id), false),
      replies.length + (await this.db.addedReply.count({ where: { state: 'labelled' } })),
    );
  }

  @Post('judges/:modelEntryId/calibrations')
  @Needs('model.assign')
  async start(
    @Param('modelEntryId', { schema: z.guid() }) modelEntryId: string,
    @Body({ schema: startCalibrationSchema }) { projectId }: StartCalibration,
  ) {
    if (!(await this.db.project.findUnique({ where: { id: projectId, archivedAt: null } })))
      throw new NotFoundException();
    await admitSpend(this.db, projectId);
    const judge = requireJudge(await judgeChoice(this.db, modelEntryId), false);
    const labels = await this.db.calibrationLabel.findMany({
      select: { number: true, labels: true },
    });
    if (labels.length !== replies.length)
      throw new ConflictException('Label all 30 replies before calibration.');
    const extra = await this.db.addedReply.findMany({
      where: { state: 'labelled' },
      orderBy: { number: 'asc' },
      select: { number: true, marks: true },
    });
    return this.db.judgeCalibration.create({
      data: {
        projectId,
        modelEntryId,
        realModel: judge.realModel,
        state: 'waiting',
        labels: [...labels, ...extra.map(({ number, marks }) => ({ number, labels: marks }))].map(
          toJson,
        ),
        marks: [],
      },
      select: { id: true, state: true },
    });
  }

  @Post('projects/:projectId/rubric-tries')
  @Needs('rubric.edit', projectInAddress)
  async tryReply(
    @Param('projectId') projectId: string,
    @Body({ schema: trySchema }) input: z.infer<typeof trySchema>,
    @CurrentCaller() caller: Caller,
  ): Promise<RubricTry> {
    const task = { projectId };
    const version =
      'versionId' in input
        ? await this.db.taskVersion.findFirst({ where: { id: input.versionId, task } })
        : null;
    const draft =
      'taskId' in input
        ? await this.db.taskDraft.findFirst({
            where: { task, taskId: input.taskId, accountId: caller.id },
          })
        : null;
    if (!version && !draft) throw new NotFoundException();
    const parsed = versionContent.safeParse(version ? readContent(version) : draft?.content);
    const content = parsed.success
      ? [...references(parsed.data)].find((a) => a.step === input.step)?.content
      : undefined;
    if (!content?.criteria.length) throw new BadRequestException('Give a question and a rubric.');
    const judge = requireJudge(await judgeChoice(this.db), false);
    return {
      warnings: rubricProblems(content),
      ...(await mark(
        this.db,
        this.settings,
        judge,
        { projectId, purpose: 'rubric_test' },
        content,
        input.reply,
      )),
    };
  }
}
