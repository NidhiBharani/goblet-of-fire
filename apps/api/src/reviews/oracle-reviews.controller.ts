import {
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
import { z } from 'zod';
import { CurrentCaller, projectGrants, type Caller } from '../access/caller.js';
import { Needs, type FindTarget } from '../access/needs.js';
import { Database, type Tx } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { draftSchema, versionContent } from '../tasks/task.schema.js';
import { availableTask, lockTask, readContent, snapshot } from '../tasks/versions.js';
import { reviewInstructions, reviewMaterial } from './ai.js';
import { authorize, currentAdvice, latestAdvice, makeAdvice, options } from './oracle-advice.js';
import { oracleReviewInput } from './oracle-input.js';
import { SETTINGS, type Settings } from '../settings.js';
import { lockPeople } from '../accounts/people.js';
import { finish, persist } from './reviews.js';
import { recordSchema } from './review.schema.js';
import { versionLabel } from './labels.js';

// Project ownership never grants access to every task's private answers.
const scope: FindTarget = async (params, db) => {
  const project = await projectInAddress(params, db);
  return project && { projectId: project.projectId };
};

const filters = z.strictObject({
  taskSetId: z.guid().optional(),
  cursor: z.guid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
type Address = { projectId: string; versionId: string };
const metadata = {
  key: true,
  name: true,
  reviewMode: true,
  taskSetId: true,
  taskSet: { select: { name: true } },
} as const;
const fields = {
  id: true,
  source: true,
  taskId: true,
  task: { select: metadata },
} as const;
const status = {
  state: { select: { state: true } },
  validation: { select: { state: true } },
} as const;
function mayReadDraft(caller: Caller, projectId: string) {
  return caller.admin || projectGrants(caller, projectId)['task.edit'] === 'yes';
}
type SavedFields = Prisma.TaskVersionGetPayload<{ select: typeof status & { number: true } }>;
/** A saved version, or a private draft, which has none of the saved fields. */
type Row = Prisma.TaskDraftGetPayload<{ select: typeof fields }> & Partial<SavedFields>;
function describe(row: Row) {
  const { key, name, taskSetId, taskSet, reviewMode } = row.task;
  const state = row.state?.state ?? 'draft';
  return {
    versionId: row.id,
    taskId: row.taskId,
    taskSetId,
    taskSetName: taskSet.name,
    key,
    name,
    number: row.number ?? null,
    privateDraft: row.number === undefined,
    source: row.source,
    reviewMode,
    state,
    validation: row.validation?.state ?? null,
  };
}

async function findTask(db: Tx, { projectId, versionId: id }: Address, caller: Caller) {
  if (!isId(id)) throw new NotFoundException();
  const where = { id, task: availableTask(projectId) };
  const include = { task: { select: metadata } };
  const saved = await db.taskVersion.findUnique({
    where,
    include: { ...include, ...status, state: true },
  });
  if (saved) return saved;
  const draft =
    mayReadDraft(caller, projectId) &&
    (await db.taskDraft.findUnique({
      where: { ...where, accountId: caller.id },
      include,
    }));
  if (!draft) throw new NotFoundException();
  return draft;
}

function inspect(row: Awaited<ReturnType<typeof findTask>>) {
  const info = describe(row);
  if ('number' in row) return { info, task: readContent(row), contentHash: row.contentHash };
  const parsed = versionContent.safeParse(row.content);
  if (!parsed.success) throw new ConflictException('Complete the draft before reviewing it.');
  const { contentHash, sessions } = snapshot(parsed.data);
  return { info, task: { ...parsed.data, sessions }, contentHash };
}

@Controller('projects/:projectId/oracle-reviews')
export class OracleReviewsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  @Get()
  @Needs(['answer.view', 'task.view', 'rubric.view'], scope)
  async list(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: filters }) { taskSetId, cursor, limit }: z.infer<typeof filters>,
  ) {
    const where = {
      task: { ...availableTask(projectId), ...(taskSetId && { taskSetId }) },
      ...(cursor && { id: { lt: cursor } }),
    };
    // Both queries use the same UUID ordering and cursor. Fetch only metadata for a page.
    const page = { take: limit + 1, orderBy: { id: 'desc' as const } };
    const saved = await this.db.taskVersion.findMany({
      where,
      select: { ...fields, ...status, number: true },
      ...page,
    });
    const drafts = mayReadDraft(caller, projectId)
      ? await this.db.taskDraft.findMany({
          where: { ...where, accountId: caller.id },
          select: fields,
          ...page,
        })
      : [];
    const rows = [...saved, ...drafts].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    return {
      versions: rows.slice(0, limit).map(describe),
      nextCursor: rows.length > limit ? rows[limit - 1]?.id : null,
    };
  }

  @Get(':versionId')
  @Needs(['answer.view', 'task.view', 'rubric.view'], scope)
  async read(@Param() p: Address, @CurrentCaller() caller: Caller) {
    const row = await findTask(this.db, p, caller);
    const { info, task, contentHash } = inspect(row);
    const { actions, active } = await options(this.db, p.projectId, caller, row);
    return {
      ...info,
      actions,
      activeReview: active && {
        id: active.id,
        state: active.state,
        assignedToMe: active.reviewerId === caller.id,
        ...recordSchema.parse(active.record),
      },
      contentHash,
      instructions: reviewInstructions('oracle'),
      ...reviewMaterial(task),
      ...('number' in row
        ? {
            review: versionLabel(row.source, row.task.reviewMode, row.state),
            feedbackId: (await latestAdvice(this.db, p.projectId, row.id))?.id ?? null,
          }
        : { oracleAdvice: currentAdvice(row) }),
    };
  }

  @Post(':versionId')
  @Needs(['answer.view', 'task.view', 'rubric.view'], scope)
  async submit(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: oracleReviewInput }) input: z.infer<typeof oracleReviewInput>,
  ) {
    const { projectId, versionId } = p;
    const { taskId } = await findTask(this.db, p, caller);
    return this.db.$transaction(async (tx) => {
      if (input.action !== 'feedback') await lockPeople(tx);
      await lockTask(tx, taskId);
      const row = await findTask(tx, p, caller);
      const permitted = await options(tx, projectId, caller, row);
      authorize(permitted, input.action, 'content' in row);
      const { info, task, contentHash } = inspect(row);
      const stale = 'The draft changed. Read it again and submit the matching contentHash.';
      if (
        (info.privateDraft || input.contentHash !== undefined) &&
        input.contentHash !== contentHash
      )
        throw new ConflictException(stale);
      const record = await makeAdvice(
        tx,
        caller,
        task,
        info.validation === 'passed' ? versionId : null,
        input,
        permitted.active,
      );
      const state = 'advisory';
      const result = { versionId, state, findings: record.findings };
      const base = '/projects/' + projectId;
      if ('content' in row) {
        const updated = await tx.taskDraft.updateMany({
          where: {
            id: versionId,
            accountId: caller.id,
            taskId,
            content: { equals: draftSchema.parse(row.content) },
          },
          data: { oracleAdvice: toJson({ ...record, contentHash }) },
        });
        if (!updated.count) throw new ConflictException(stale);
        return { ...result, reviewId: null, path: base + '/tasks/' + taskId + '/edit' };
      }
      const review =
        (input.action !== 'feedback' && permitted.active) ||
        (await tx.taskReview.create({
          data: {
            projectId,
            versionId,
            taskId,
            authorId: row.authorId,
            mode: info.reviewMode,
            state,
            record: toJson(record),
          },
        }));
      if (input.action !== 'feedback') {
        review.reviewerId = caller.id;
        await finish(tx, this.settings.publicUrl, review, record);
        await persist(tx, review, record);
      }
      return {
        ...result,
        state: review.state,
        outcome: review.outcome,
        reviewId: review.id,
        path: base + '/reviews/' + review.id,
      };
    });
  }
}
