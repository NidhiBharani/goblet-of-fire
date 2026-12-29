import { admitSpend } from '../experiments/project-budget.js';
import { randomUUID } from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Param,
  Inject,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, type FindTarget } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import type { TaskReview } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { lockPeople } from '../accounts/people.js';
import { lockTask, readContent } from '../tasks/versions.js';
import { addLink, alignment, applyRequested, carry, scoring } from './checks.js';
import {
  assign,
  send,
  decision,
  recordSchema,
  reasonSchema,
  answerSchema,
  messageSchema,
  link,
  problem,
  checkSchema,
  type ReviewCheck,
  type ReviewRecord,
} from './review.schema.js';
import {
  author,
  choose,
  eligible,
  findReview,
  open,
  persist,
  finish,
  notify,
  detail,
  summary,
  publishState,
  reset,
  type Address,
  type Db,
} from './reviews.js';

const editSuggestion = z.object({ replacement: z.string().optional() }).nullish();
const target: FindTarget = async ({ reviewId, projectId }, db) => {
  if (!isId(reviewId) || !isId(projectId)) return;
  const r = await db.taskReview.findUnique({ where: { id: reviewId, projectId } });
  return r ? { projectId, ownerId: r.authorId } : undefined;
};
const taskOwner: FindTarget = async ({ taskId, projectId }, db) => {
  if (!isId(taskId) || !isId(projectId)) return;
  const t = await db.task.findUnique({
    where: { id: taskId, projectId },
    include: { versions: { orderBy: { number: 'desc' }, take: 1 } },
  });
  return t ? { projectId, ownerId: t.versions[0]?.authorId ?? t.ownerId } : undefined;
};
@Controller('projects/:projectId')
export class ReviewsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  @Get('tasks/:taskId/reviewers')
  @Needs('review.assign', taskOwner)
  async reviewers(
    @Param() p: { projectId: string; taskId: string },
    @Query('versionId') id?: string,
  ) {
    if (id && !isId(id)) throw new NotFoundException();
    const v = await this.db.taskVersion.findFirst({
      where: { taskId: p.taskId, ...(id ? { id } : {}) },
      orderBy: { number: 'desc' },
    });
    if (!v) throw new NotFoundException();
    return eligible(this.db, p.projectId, v);
  }
  @Post('task-versions/:versionId/reviews')
  @Needs('task.edit', projectInAddress)
  async send(
    @Param() { projectId, versionId }: { projectId: string; versionId: string },
    @CurrentCaller() caller: Caller,
    @Body({ schema: send }) input: z.infer<typeof send>,
  ) {
    return this.db.$transaction(async (tx) => {
      const found =
        isId(versionId) &&
        (await tx.taskVersion.findFirst({
          where: { id: versionId, task: { projectId } },
          select: { taskId: true },
        }));
      if (!found) throw new NotFoundException();
      const { taskId } = found;
      // Like deactivation, take the people lock before the task lock. Otherwise
      // a new assignment could commit after its reviewer has lost access.
      await lockPeople(tx);
      await lockTask(tx, taskId);
      const v = await tx.taskVersion.findUniqueOrThrow({
        where: { id: versionId },
        include: { validation: true, state: true, task: true },
      });
      if (v.validation?.state !== 'passed') throw new ConflictException('Pass validation first.');
      if (caller.id !== v.authorId && !caller.admin) throw new ForbiddenException();
      const mode = v.task.reviewMode;
      if (mode === 'ai_only' || mode === 'ai_and_human') await admitSpend(tx, projectId);
      if (mode === 'none') throw new ConflictException('Use Mark as ready.');
      const failed = await tx.taskReview.findFirst({ where: { versionId, state: 'ai_failed' } });
      if (v.state?.state !== 'draft' && !failed)
        throw new ConflictException('Only a draft can be sent.');
      const reviewerId =
        mode === 'ai_only'
          ? null
          : await choose(tx, projectId, v, v.authorId, input.reviewerId ?? failed?.reviewerId);
      if (reviewerId === caller.id) throw new ConflictException('Choose someone else.');
      const previous = await tx.taskVersion.findFirst({
        where: { taskId, number: { lt: v.number }, state: { state: 'accepted' } },
        orderBy: { number: 'desc' },
      });
      const record = recordSchema.parse({});
      if (previous) await carry(tx, previous, v, record);
      const content = readContent(v);
      record.findings = await scoring(tx, versionId, content);
      if (mode === 'human_only') {
        alignment(content, record, input.evidence);
        record.originalEvidence = { links: record.links, requests: record.requests };
      }
      const data = {
        projectId,
        taskId,
        versionId,
        mode,
        reviewerId,
        authorId: v.authorId,
        state: mode === 'human_only' ? 'open' : 'ai_running',
        previousId: previous?.id ?? null,
        record: toJson(record),
      };
      const r = failed
        ? await tx.taskReview.update({ where: { id: failed.id }, data })
        : await tx.taskReview.create({ data });
      await publishState(tx, r, record, 'in_review');
      if (reviewerId)
        await notify(
          tx,
          this.settings.publicUrl,
          r,
          reviewerId,
          'A task is ready for your review.',
        );
      return detail(tx, r, caller);
    });
  }
  @Get('reviews')
  @Needs('rubric.view', projectInAddress)
  async list(@Param('projectId') projectId: string, @CurrentCaller() caller: Caller) {
    const archived = await this.db.task.findMany({
      where: { projectId, archivedAt: { not: null } },
      select: { id: true },
    });
    const rows = await this.db.taskReview.findMany({
      where: {
        projectId,
        taskId: { notIn: archived.map((task) => task.id) },
        state: { in: ['open', 'declined', 'ai_running', 'ai_failed'] },
        OR: [
          { reviewerId: caller.id, state: { in: ['open', 'ai_running'] } },
          { authorId: caller.id },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
    return (await Promise.all(rows.map((r) => summary(this.db, r, caller)))).sort(
      (a, b) => Number(b.mine) - Number(a.mine),
    );
  }
  @Get('reviews/:reviewId')
  @Needs('rubric.view', target)
  async read(@Param() p: Address, @CurrentCaller() caller: Caller) {
    return detail(this.db, await findReview(this.db, p), caller);
  }
  private change(
    p: Address,
    caller: Caller,
    edit: (r: TaskReview, record: ReviewRecord, tx: Db) => Promise<void> | void,
    assigning = false,
  ) {
    return this.db.$transaction(async (tx) => {
      if (assigning) await lockPeople(tx);
      const r = await findReview(tx, p, true);
      const record = recordSchema.parse(r.record);
      await edit(r, record, tx);
      return detail(tx, await persist(tx, r, record), caller);
    });
  }
  @Post('reviews/:reviewId/withdraw')
  @Needs('task.edit', target)
  withdraw(@Param() p: Address, @CurrentCaller() caller: Caller) {
    return this.change(p, caller, async (r, record, tx) => {
      author(r, caller);
      if (['finished', 'withdrawn', 'advisory'].includes(r.state)) throw new ConflictException();
      r.state = 'withdrawn';
      await publishState(tx, r, record, 'draft');
      if (r.reviewerId)
        await notify(tx, this.settings.publicUrl, r, r.reviewerId, 'The review was withdrawn.');
    });
  }
  @Put('reviews/:reviewId/reviewer')
  @Needs('review.assign', target)
  reassign(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: assign }) { reviewerId }: z.infer<typeof assign>,
  ) {
    return this.change(
      p,
      caller,
      async (r, record, tx) => {
        if (
          !['open', 'declined', 'ai_running', 'ai_failed'].includes(r.state) ||
          r.mode === 'ai_only' ||
          r.reviewerId === reviewerId
        )
          throw new ConflictException();
        const v = await tx.taskVersion.findUniqueOrThrow({ where: { id: r.versionId } });
        const old = r.reviewerId;
        r.reviewerId = await choose(tx, p.projectId, v, r.authorId, reviewerId);
        if (r.state === 'declined') r.state = 'open';
        reset(record);
        record.reassignedAt = new Date().toISOString();
        if (record.originalEvidence) alignment(readContent(v), record, record.originalEvidence);
        if (old) await notify(tx, this.settings.publicUrl, r, old, 'The review was reassigned.');
        await notify(
          tx,
          this.settings.publicUrl,
          r,
          reviewerId,
          'The review is now assigned to you.',
        );
      },
      true,
    );
  }
  @Post('reviews/:reviewId/decline')
  @Needs('task.review', target)
  decline(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: reasonSchema }) input: z.infer<typeof reasonSchema>,
  ) {
    return this.change(p, caller, async (r, record, tx) => {
      await open(tx, r, caller);
      r.state = 'declined';
      record.declineReason = input.reason;
      await notify(
        tx,
        this.settings.publicUrl,
        r,
        r.authorId,
        'Review declined. Choose another reviewer.',
      );
    });
  }
  @Put('reviews/:reviewId/answers/:check')
  @Needs('task.review', target)
  answer(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Param('check', { schema: checkSchema }) check: ReviewCheck,
    @Body({ schema: answerSchema }) input: z.infer<typeof answerSchema>,
  ) {
    return this.change(p, caller, async (r, record, tx) => {
      await open(tx, r, caller);
      if (check === 'alignment' && input.evidence)
        alignment(
          readContent(await tx.taskVersion.findUniqueOrThrow({ where: { id: r.versionId } })),
          record,
          input.evidence,
        );
      record.answers = record.answers.filter((a) => a.check !== check);
      record.answers.push({ check, ...input });
    });
  }
  @Post('reviews/:reviewId/links')
  @Needs('task.review', target)
  link(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: link }) input: z.infer<typeof link>,
  ) {
    return this.change(p, caller, async (r, record, tx) => {
      await open(tx, r, caller);
      const version = await tx.taskVersion.findUniqueOrThrow({ where: { id: r.versionId } });
      addLink(readContent(version), record, input);
    });
  }
  @Post('reviews/:reviewId/findings')
  @Needs('task.review', target)
  add(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: problem }) input: z.infer<typeof problem>,
  ) {
    return this.change(p, caller, async (r, record, tx) => {
      await open(tx, r, caller);
      record.findings.push({ ...input, id: randomUUID(), source: 'reviewer', decision: 'change' });
    });
  }
  @Put('reviews/:reviewId/findings/:findingId')
  @Needs('task.review', target)
  decide(
    @Param() p: Address & { findingId: string },
    @CurrentCaller() caller: Caller,
    @Body({ schema: decision }) input: z.infer<typeof decision>,
  ) {
    return this.change(p, caller, async (r, record, tx) => {
      await open(tx, r, caller);
      const f = record.findings.find((f) => f.id === p.findingId);
      if (!f) throw new NotFoundException();
      f.decision = input.decision;
      if (input.reason) f.decisionReason = input.reason;
      if (input.decision === 'change') f.replacement = input.suggestion;
    });
  }
  @Post('reviews/:reviewId/finish')
  @Needs('task.review', target)
  finish(@Param() p: Address, @CurrentCaller() caller: Caller) {
    return this.change(p, caller, async (r, record, tx) => {
      await open(tx, r, caller);
      return finish(tx, this.settings.publicUrl, r, record);
    });
  }
  @Post('reviews/:reviewId/messages')
  @Needs('rubric.view', target)
  message(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: messageSchema }) input: z.infer<typeof messageSchema>,
  ) {
    return this.change(p, caller, (r, record) => {
      if (caller.id !== r.authorId && caller.id !== r.reviewerId) throw new ForbiddenException();
      record.messages.push({
        ...input,
        name: caller.name,
        authorId: caller.id,
        at: new Date().toISOString(),
      });
    });
  }
  @Post('reviews/:reviewId/findings/:findingId/dismiss')
  @Needs('task.edit', target)
  dismiss(
    @Param() p: Address & { findingId: string },
    @CurrentCaller() caller: Caller,
    @Body({ schema: reasonSchema }) input: z.infer<typeof reasonSchema>,
  ) {
    return this.change(p, caller, async (r, record, tx) => {
      if (caller.id !== r.authorId) throw new ForbiddenException();
      if (r.mode !== 'ai_only' || r.outcome !== 'changes_requested' || record.ai?.submittedBy)
        throw new ConflictException();
      const f = record.findings.find((f) => f.id === p.findingId);
      if (!f || f.decision) throw new ConflictException();
      f.decision = 'dismiss';
      f.decisionReason = input.reason;
      if (record.findings.every((f) => f.decision === 'dismiss'))
        await finish(tx, this.settings.publicUrl, r, record);
      else await publishState(tx, r, record, 'changes_requested');
    });
  }
  @Post(['reviews/:reviewId/findings/:findingId/apply', 'reviews/:reviewId/answers/:check/apply'])
  @Needs(['task.edit', 'answer.view'], target)
  apply(
    @Param() p: Address & { findingId?: string; check?: string },
    @CurrentCaller() caller: Caller,
    @Body({ schema: editSuggestion }) input: z.infer<typeof editSuggestion>,
  ) {
    return this.db.$transaction(async (tx) => {
      const r = await findReview(tx, p, true);
      author(r, caller);
      const record = recordSchema.parse(r.record);
      const f = record.findings.find((f) => f.id === p.findingId);
      const answer = record.answers.find((a) => a.check === p.check);
      const s =
        answer?.decision === 'change' ? answer.suggestion : (f?.replacement ?? f?.suggestion);
      if (
        !s ||
        r.outcome !== 'changes_requested' ||
        f?.decision === 'dismiss' ||
        f?.decision === 'keep'
      )
        throw new ConflictException();
      const key = { taskId: r.taskId, accountId: caller.id };
      const where = { taskId_accountId: key };
      const draft = await tx.taskDraft.findUnique({ where });
      if (draft && draft.basedOnVersionId !== r.versionId)
        throw new ConflictException('A different draft is open.');
      const original =
        draft?.content ??
        readContent(await tx.taskVersion.findUniqueOrThrow({ where: { id: r.versionId } }));
      // A draft begun anew holds none of the changes.
      if (!draft) record.applied = [];
      const content = toJson(
        applyRequested(original, record, {
          ...s,
          path: f ? '/findings/' + f.id : '/answers/' + (p.check ?? ''),
          new: input?.replacement ?? s.new,
        }),
      );
      await persist(tx, r, record);
      return tx.taskDraft.upsert({
        where,
        omit: { oracleAdvice: true },
        create: { ...key, content, source: 'written', basedOnVersionId: r.versionId },
        update: { content },
      });
    });
  }
}
