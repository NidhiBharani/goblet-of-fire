import { RecordedPages } from '../platform/demo.js';
import { covers } from '../access/access.guard.js';
import { decisions } from './decisions.js';
import { decisionInput } from './report.schema.js';
import { isId } from '../is-id.js';
import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, projectGrants, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { experimentInAddress } from '../experiments/experiments.controller.js';
import { Experiments } from '../experiments/experiments.js';
import { SETTINGS, type Settings } from '../settings.js';
import { runQuery } from '../trail/trail.schema.js';
import { reportVersions } from './versions.js';
import { makeReport, present, publishable, validateChosen } from './report.js';
import { reportText, snapshotSchema, type ReportText } from './report.schema.js';
type Address = { projectId: string; experimentId: string };
type Choice = z.infer<typeof runQuery>;
const left = (q: Choice) => q['awaiting-diagnosis'] === 'left-out';
@RecordedPages()
@Controller('projects/:projectId/experiments/:experimentId/report')
export class ReportController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Experiments) private readonly experiments: Experiments,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  private async draft(p: Address) {
    const e = await this.experiments.read(p.projectId, p.experimentId);
    const stored = await this.db.reportDraft.findUnique({ where: { experimentId: e.id } });
    const text = reportText.parse(
      stored?.text ?? { recommendation: '', conclusion: '', notes: '', chosenTrialIds: [] },
    );
    return {
      e,
      r: await makeReport(
        this.db,
        this.experiments,
        this.settings.gradingUrl,
        p.projectId,
        e,
        text,
      ),
    };
  }
  private async publication(row: { publishedAt: Date; publishedById: string }) {
    const { name } = await this.db.account.findUniqueOrThrow({
      where: { id: row.publishedById },
      select: { name: true },
    });
    return { at: row.publishedAt, by: name };
  }
  private async published(p: Address, q: Choice, number?: number) {
    const row = await this.db.reportVersion.findFirst({
      where: { experimentId: p.experimentId, ...(number ? { number } : {}) },
      orderBy: { number: 'desc' },
    });
    if (!row) throw new NotFoundException();
    const snapshot = snapshotSchema.parse(row.snapshot);
    snapshot.taskVersions ??= await reportVersions(
      this.db,
      p.projectId,
      p.experimentId,
      snapshot.setup,
    );
    return present(
      snapshot,
      row.number,
      await this.publication(row),
      left(q),
      await decisions(this.db, p.experimentId, row.number),
    );
  }
  @Get()
  @Needs('experiment.view', experimentInAddress)
  async read(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Query({ schema: runQuery }) q: Choice,
  ) {
    const e = await this.experiments.read(p.projectId, p.experimentId);
    if (
      !caller.admin &&
      !covers(projectGrants(caller, p.projectId)['report.edit'], caller, {
        projectId: p.projectId,
        ownerId: e.owner.id,
      })
    )
      return this.published(p, q);
    const { r } = await this.draft(p);
    const latest = await this.db.reportVersion.aggregate({
      where: { experimentId: e.id },
      _max: { number: true },
    });
    return { ...present(r, null, null, left(q)), latestVersion: latest._max.number ?? 0 };
  }
  @Get('versions/:number')
  @Needs('experiment.view', experimentInAddress)
  async version(@Param() p: Address & { number: string }, @Query({ schema: runQuery }) q: Choice) {
    const number = z.coerce.number().int().positive().safeParse(p.number);
    if (!number.success || !isId(p.experimentId)) throw new NotFoundException();
    const e = await this.db.experiment.findFirst({
      where: { id: p.experimentId, projectId: p.projectId },
      select: { id: true },
    });
    if (!e) throw new NotFoundException();
    return this.published(p, q, number.data);
  }
  @Post('versions/:number/decisions')
  @Needs('report.decide', experimentInAddress)
  async decide(
    @Param() p: Address & { number: string },
    @Body({ schema: decisionInput }) input: z.infer<typeof decisionInput>,
    @CurrentCaller() caller: Caller,
  ) {
    const number = z.coerce.number().int().positive().max(2147483647).safeParse(p.number).data;
    if (!number) throw new NotFoundException();
    const experimentId = p.experimentId;
    if (
      !isId(experimentId) ||
      !(await this.db.experiment.findFirst({
        where: { id: experimentId, projectId: p.projectId },
      })) ||
      !(await this.db.reportVersion.findUnique({
        where: { experimentId_number: { experimentId, number } },
      }))
    )
      throw new NotFoundException();
    await this.db.reportDecision.create({
      data: { experimentId, number, ...input, accountId: caller.id, name: caller.name },
    });
    return decisions(this.db, experimentId, number);
  }
  @Put()
  @Needs('report.edit', experimentInAddress)
  async edit(
    @Param() p: Address,
    @Body({ schema: reportText }) text: ReportText,
    @Query({ schema: runQuery }) q: Choice,
  ) {
    const e = await this.experiments.read(p.projectId, p.experimentId);
    await validateChosen(this.db, e.id, text);
    const data = { text: toJson(text) };
    await this.db.reportDraft.upsert({
      where: { experimentId: e.id },
      create: { experimentId: e.id, ...data },
      update: data,
    });
    return present(
      await makeReport(this.db, this.experiments, this.settings.gradingUrl, p.projectId, e, text),
      null,
      null,
      left(q),
    );
  }
  @Post('publish')
  @Needs('report.edit', experimentInAddress)
  async publish(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Query({ schema: runQuery }) q: Choice,
  ) {
    const { e, r } = await this.draft(p);
    publishable(e, r);
    const row = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Experiment" WHERE id=${e.id}::uuid FOR UPDATE`;
      const last = await tx.reportVersion.aggregate({
        where: { experimentId: e.id },
        _max: { number: true },
      });
      return tx.reportVersion.create({
        data: {
          experimentId: e.id,
          number: (last._max.number ?? 0) + 1,
          publishedById: caller.id,
          snapshot: toJson(r),
        },
      });
    });
    return present(r, row.number, { at: row.publishedAt, by: caller.name }, left(q));
  }
}
