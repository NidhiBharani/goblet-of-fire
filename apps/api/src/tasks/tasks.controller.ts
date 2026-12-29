import { RecordedPages } from '../platform/demo.js';
import { resultsAffected } from '../email/emails.js';
import { admitSpend } from '../experiments/project-budget.js';
import { inUseStates, versionLabel } from '../reviews/labels.js';
import { currentAdvice, latestAdvice } from '../reviews/oracle-advice.js';
import { memoryCheck } from './memory-check.js';
import { differences, effect, taskValues } from '../trail/differences.js';
import { taskRow, replies, replyCount, grants } from '../trail/sources.js';
import type { TaskHistory } from '../trail/trail.schema.js';
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  PreconditionFailedException,
  Put,
  Query,
} from '@nestjs/common';
import type { IncomingHttpHeaders } from 'node:http';
import { contentHash } from '../content-hash.js';
import { readTaskVersions } from './task-versions.js';
import { z } from 'zod';
import { CurrentCaller, canViewAnswers, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { Prisma, type TaskDraft, type TaskVersion } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import {
  checkTypeSchema,
  draftSchema,
  editTaskSchema,
  networkPolicySchema,
  createTaskSchema,
  measureSchema,
  privateDraftSchema,
  saveSchema,
  taskVersionSchema,
  taskListSchema,
  validationSchema,
  type TaskSummary,
  type VersionContent,
} from './task.schema.js';
import {
  availableTask,
  inspect,
  lockTask,
  readContent,
  refuse,
  snapshot,
  type Problem,
} from './versions.js';

const taskFilters = z.object({
  taskSetVersionId: z.guid().optional(),
  taskSetId: z.guid().optional(),
  focus: z.string().optional(),
  measures: measureSchema.optional(),
});
const from = z.object({ fromVersionId: z.guid() });
type Address = { projectId: string; taskId: string };
type DraftHeaders = Pick<IncomingHttpHeaders, 'if-match' | 'if-none-match'>;

function stale(): never {
  throw new PreconditionFailedException('The private draft changed. Read it again before writing.');
}

// Compare the same row and contents in the mutation itself, even if a browser wrote after the read.
function observed(draft: TaskDraft) {
  return {
    id: draft.id,
    basedOnVersionId: draft.basedOnVersionId,
    source: draft.source,
    content: { equals: draft.content ?? {} },
  };
}

type VersionAddress = { projectId: string; versionId: string };
const include = {
  agent: true,
  taskSet: { select: { name: true } },
  versions: { include: { state: true }, orderBy: { number: 'desc' } },
} satisfies Prisma.TaskInclude;
type Row = Prisma.TaskGetPayload<{ include: typeof include }>;
/** What a task list says of a draft, which may be unfinished in any part. */
const draftOutline = z.object({
  steps: z
    .array(
      z.object({
        session: z.number().catch(1),
        checks: z.array(z.object({ type: checkTypeSchema })).catch([]),
        criteria: z.array(z.unknown()).catch([]),
      }),
    )
    .catch([]),
  checks: z.array(z.object({ type: checkTypeSchema })).catch([]),
  criteria: z.array(z.unknown()).catch([]),
  networkPolicy: networkPolicySchema.catch('no_internet'),
});
/** A task that was never saved as a version is described by the caller's own `draft`. */
function summary(
  t: Row,
  v: Row['versions'][number] | undefined,
  hasMyDraft: boolean,
  draft?: Prisma.JsonValue,
): TaskSummary {
  const c = v ? readContent(v) : draftOutline.parse(draft ?? {});
  const assessments = [...c.steps, c];
  const checkTypes = assessments.flatMap((a) => a.checks.map((x) => x.type));
  return taskListSchema.element.parse({
    taskId: t.id,
    taskSetId: t.taskSetId,
    taskSetName: t.taskSet.name,
    ownerId: t.ownerId,
    ...(t.disabled && { disabled: true }),
    ...(t.archivedAt ? { archivedAt: t.archivedAt.toISOString() } : {}),
    key: t.key,
    name: t.name,
    agent: t.agent,
    tags: t,
    reviewMode: t.reviewMode,
    review: versionLabel(v?.source ?? '', t.reviewMode, v?.state),
    consistency: v?.state?.consistency ?? null,
    versionId: v?.id ?? '',
    number: v?.number ?? 0,
    state: v?.state?.state ?? 'draft',
    sessionCount: new Set(c.steps.map((s) => s.session)).size,
    checkTypes,
    graderTypes: [
      ...new Set([
        ...checkTypes,
        ...(assessments.some((a) => a.criteria.length) ? ['rubric'] : []),
      ]),
    ],
    networkPolicy: c.networkPolicy,
    allowedDomains: v?.allowedDomains ?? [],
    inUseVersionId: t.versions.find((x) => inUseStates.includes(x.state?.state ?? ''))?.id ?? null,
    hasMyDraft,
  });
}
function hidden(caller: Caller, projectId: string) {
  return !canViewAnswers(caller, projectId);
}
function missing(): never {
  throw new NotFoundException('No such task, version or private draft in this project.');
}
function visibleAssessment(
  c: Pick<VersionContent, 'answer' | 'criteria' | 'checks'>,
  answersHidden: boolean,
) {
  return {
    answer: answersHidden ? undefined : c.answer,
    criteria: c.criteria.map((x) =>
      answersHidden ? { id: x.id, text: x.text, weight: x.weight, required: x.required } : x,
    ),
    checks: c.checks.map((x) => ({
      weight: 1,
      required: false,
      path: null,
      expected: 'pattern' in x ? x.pattern : null,
      ...x,
      ...(answersHidden ? { test_files: undefined } : {}),
    })),
  };
}
function show(t: Row, v: Row['versions'][number], caller: Caller, hasMyDraft: boolean) {
  const answersHidden = hidden(caller, t.projectId);
  const c = readContent(v);
  const { authorId, source, createdAt, contentHash, note, question } = v;
  return taskVersionSchema.parse({
    ...summary(t, v, hasMyDraft),
    ...c,
    authorId,
    createdAt: createdAt.toISOString(),
    source,
    contentHash,
    note,
    question,
    partHashes: snapshot(c).partHashes,
    answersHidden,
    ...visibleAssessment(c, answersHidden),
    steps: c.steps.map((step) => ({ ...step, ...visibleAssessment(step, answersHidden) })),
  });
}
export async function makeTask(
  tx: Prisma.TransactionClient,
  projectId: string,
  createdById: string,
  input: z.infer<typeof createTaskSchema>,
) {
  const { key, name, tags, reviewMode, taskSetId } = input;
  const rows =
    await tx.$executeRaw`SELECT 1 FROM "TaskSet" WHERE id=${taskSetId}::uuid AND "projectId"=${projectId}::uuid AND "archivedAt" IS NULL FOR UPDATE`;
  if (!rows) throw new NotFoundException('No such task set in this project.');
  if (await tx.task.findUnique({ where: { taskSetId_key: { taskSetId, key } } }))
    throw new ConflictException('Task key already in use.');
  return tx.task.create({
    data: {
      projectId,
      taskSetId,
      createdById,
      ownerId: createdById,
      key,
      name,
      ...tags,
      reviewMode:
        reviewMode ??
        (await tx.project.findUniqueOrThrow({ where: { id: projectId } })).startingMode,
    },
  });
}
@RecordedPages()
@Controller('projects/:projectId')
export class TasksController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  private async task({ projectId, taskId: id }: Address, tx: Prisma.TransactionClient = this.db) {
    if (!isId(id)) missing();
    return (await tx.task.findUnique({ where: { id, projectId }, include })) ?? missing();
  }
  private async version({ projectId, versionId: id }: VersionAddress) {
    if (!isId(id)) missing();
    return (
      (await this.db.taskVersion.findUnique({
        where: { id, task: { projectId } },
        include: { validation: true },
      })) ?? missing()
    );
  }
  @Get('task-versions')
  @Needs('task.view', projectInAddress)
  async all(@Param('projectId') projectId: string, @Query('taskSetVersionId') set?: string) {
    const ids = set
      ? ((isId(set)
          ? (await this.db.taskSetVersion.findFirst({ where: { id: set, set: { projectId } } }))
              ?.taskVersionIds
          : undefined) ?? missing())
      : undefined;
    const versions = await readTaskVersions(this.db, {
      task: ids ? { projectId } : availableTask(projectId),
      ...(ids ? { id: { in: ids } } : {}),
    });
    if (!ids) return versions;
    const byId = new Map(versions.map((v) => [v.versionId, v]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
  @Get('tasks')
  @Needs('task.view', projectInAddress)
  async list(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: taskFilters }) filters: z.infer<typeof taskFilters>,
  ) {
    const { taskSetId, focus, measures, taskSetVersionId: set } = filters;
    const ordered = taskSetId
      ? ((await this.db.taskSet.findUnique({ where: { id: taskSetId, projectId } }))?.taskIds ??
        missing())
      : undefined;
    const ids = set
      ? ((isId(set)
          ? (await this.db.taskSetVersion.findFirst({ where: { id: set, set: { projectId } } }))
              ?.taskVersionIds
          : undefined) ?? missing())
      : undefined;
    const tasks = await this.db.task.findMany({
      where: {
        projectId,
        ...(ids ? {} : { archivedAt: null }),
        ...(taskSetId ? { taskSetId } : {}),
        ...(focus !== undefined ? { focus } : {}),
        ...(measures ? { measures } : {}),
      },
      include: {
        ...include,
        drafts: { where: { accountId: caller.id }, select: { content: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const rows = tasks.flatMap((t) => {
      const v = ids ? t.versions.find((x) => ids.includes(x.id)) : t.versions[0];
      return !v && (ids || !t.drafts.length)
        ? []
        : [summary(t, v, !!t.drafts.length, t.drafts[0]?.content)];
    });
    const order = ids ?? ordered;
    if (!order) return rows;
    const byId = new Map(rows.map((row) => [ids ? row.versionId : row.taskId, row]));
    return order.flatMap((id) => byId.get(id) ?? []);
  }
  @Get('task-versions/:versionId')
  @Needs('task.view', projectInAddress)
  async read(@Param() p: VersionAddress, @CurrentCaller() caller: Caller) {
    const v = await this.version(p);
    const t = await this.task({ ...p, taskId: v.taskId });
    const result = show(
      t,
      t.versions.find((x) => x.id === v.id) ?? missing(),
      caller,
      !!(await this.mine(t.id, caller.id)),
    );
    if (result.answersHidden || !grants(caller, p.projectId)['rubric.view']) return result;
    const advice = await latestAdvice(this.db, p.projectId, v.id);
    return advice ? { ...result, oracleReviewId: advice.id } : result;
  }
  @Get('tasks/:taskId/versions')
  @Needs('task.view', projectInAddress)
  async versions(@Param() p: Address, @CurrentCaller() caller: Caller) {
    const t = await this.task(p);
    const mine = !!(await this.mine(t.id, caller.id));
    const rows = t.versions.map((v) => taskRow(t, v));
    const runs = grants(caller, p.projectId)['experiment.view']
      ? await this.db.trial.findMany({
          where: { projectId: p.projectId, taskVersion: { taskId: t.id }, runId: { not: null } },
          distinct: ['runId', 'taskVersionId'],
          select: {
            taskVersionId: true,
            run: { select: { id: true, number: true, experimentId: true } },
          },
        })
      : [];
    const saved = await replies(this.db, p.projectId);
    const answers = !hidden(caller, p.projectId);
    const history: TaskHistory[] = [];
    for (const v of [...t.versions].reverse()) {
      const row = taskRow(t, v);
      const prior = history.at(-1);
      const changes = differences(
        rows.find((r) => r.number === v.number - 1),
        row,
        answers,
      );
      const values = taskValues(row.content, answers);
      function part(key: keyof typeof values): TaskHistory['parts']['answer'] {
        const changed = changes.some((d) => d.part === key);
        return {
          state: !prior ? 'first' : changed ? 'changed' : 'unchanged',
          since: changed ? v.number : (prior?.parts[key].since ?? v.number),
          value: values[key],
        };
      }
      history.push({
        runs: runs.flatMap((r) =>
          r.run && r.taskVersionId === v.id
            ? [{ runId: r.run.id, number: r.run.number, experimentId: r.run.experimentId }]
            : [],
        ),
        ...show(t, v, caller, mine),
        savedById: v.savedById,
        startedFromId: v.startedFromId,
        differences: changes,
        effect: effect('task', prior ? changes : [], replyCount(rows, saved, row, row.at)),
        parts: {
          question: part('question'),
          reasoning: part('reasoning'),
          answer: part('answer'),
          criteria: part('criteria'),
          checks: part('checks'),
        },
      });
    }
    return history.reverse();
  }
  @Post('tasks')
  @Needs('task.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: createTaskSchema }) input: z.infer<typeof createTaskSchema>,
  ) {
    return this.db.$transaction(async (tx) => {
      const t = await makeTask(tx, projectId, caller.id, input);
      return tx.taskDraft.create({
        data: { taskId: t.id, accountId: caller.id, content: {}, source: 'written' },
      });
    });
  }
  @Patch('tasks/:taskId')
  @Needs('task.edit', projectInAddress)
  async edit(
    @Param() p: Address,
    @Body({ schema: editTaskSchema }) input: z.infer<typeof editTaskSchema>,
  ) {
    return this.db.$transaction(async (tx) => {
      if (!isId(p.taskId)) missing();
      await lockTask(tx, p.taskId);
      const t = await this.task(p, tx);
      if (input.reviewMode && t.versions.some((v) => v.state?.state === 'in_review'))
        throw new ConflictException('Review in progress.');
      const { tags, name, reviewMode } = input;
      if (
        tags?.measures === 'memory' &&
        t.measures !== 'memory' &&
        t.versions.some((v) => {
          const { steps } = readContent(v);
          return steps.some(
            (s, i) => i > 0 && s.session !== steps[i - 1]?.session && !s.resetWorkspace,
          );
        })
      )
        throw new ConflictException(
          'A saved version retains files across sessions. Memory tasks require a reset.',
        );
      return tx.task.update({
        where: { id: t.id },
        data: {
          ...(name ? { name } : {}),
          ...(reviewMode ? { reviewMode } : {}),
          ...tags,
        },
      });
    });
  }
  private mine(taskId: string, accountId: string, tx: Prisma.TransactionClient = this.db) {
    return tx.taskDraft.findUnique({ where: { taskId_accountId: { taskId, accountId } } });
  }
  private async matching(taskId: string, accountId: string, headers: DraftHeaders) {
    const draft = await this.mine(taskId, accountId);
    if (headers['if-none-match'] !== undefined) stale();
    const expected = headers['if-match'];
    if (expected !== undefined) {
      if (!draft) stale();
      const revision = contentHash(privateDraftSchema.parse(draft));
      if (expected !== revision && expected !== '"' + revision + '"') stale();
    }
    return draft ?? missing();
  }
  @Get('tasks/:taskId/draft')
  @Needs(['task.edit', 'answer.view'], projectInAddress)
  async draft(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Query('fromVersionId') fromVersionId?: string,
  ) {
    const task = await this.task(p);
    const row = await this.mine(p.taskId, caller.id);
    // Opening the editor must not create a draft or replace someone’s work.
    if (!row) {
      const v = task.versions.find((version) => version.id === fromVersionId) ?? missing();
      return {
        taskId: p.taskId,
        basedOnVersionId: v.id,
        source: v.source,
        content: readContent(v),
        preview: true,
      };
    }
    return {
      ...row,
      oracleAdvice: grants(caller, p.projectId)['rubric.view'] ? currentAdvice(row) : null,
    };
  }
  @Post('tasks/:taskId/draft')
  @Needs(['task.edit', 'answer.view'], projectInAddress)
  async start(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: from }) input: z.infer<typeof from>,
    @Headers() headers: DraftHeaders,
  ) {
    const t = await this.task(p);
    const v = t.versions.find((x) => x.id === input.fromVersionId) ?? missing();
    return this.write(p, caller.id, draftSchema.parse(readContent(v)), headers, v);
  }
  @Put('tasks/:taskId/draft')
  @Needs('task.edit', projectInAddress)
  async put(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: draftSchema }) content: z.infer<typeof draftSchema>,
    @Headers() headers: DraftHeaders,
  ) {
    await this.task(p);
    return this.write(p, caller.id, content, headers);
  }
  private async write(
    { taskId }: Address,
    accountId: string,
    content: z.infer<typeof draftSchema>,
    headers: DraftHeaders,
    v?: TaskVersion,
  ) {
    const base = { basedOnVersionId: v?.id ?? null, source: 'written' };
    const create = { taskId, accountId, content, ...base };
    const update = { content, ...(v ? base : {}) };
    if (headers['if-none-match'] !== undefined) {
      if (headers['if-none-match'] !== '*' || headers['if-match'] !== undefined) stale();
      const [created] = await this.db.taskDraft.createManyAndReturn({
        data: create,
        omit: { oracleAdvice: true },
        skipDuplicates: true,
      });
      return created ?? stale();
    }
    if (headers['if-match'] !== undefined) {
      const draft = await this.matching(taskId, accountId, headers);
      const [updated] = await this.db.taskDraft.updateManyAndReturn({
        where: { taskId, accountId, ...observed(draft) },
        omit: { oracleAdvice: true },
        data: update,
      });
      return updated ?? stale();
    }
    return this.db.taskDraft.upsert({
      where: { taskId_accountId: { taskId, accountId } },
      omit: { oracleAdvice: true },
      create,
      update,
    });
  }
  @Delete('tasks/:taskId/draft')
  @Needs('task.edit', projectInAddress)
  async discard(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Headers() headers: DraftHeaders,
  ) {
    await this.task(p);
    const guarded = headers['if-match'] !== undefined || headers['if-none-match'] !== undefined;
    const draft = guarded ? await this.matching(p.taskId, caller.id, headers) : null;
    const result = await this.db.taskDraft.deleteMany({
      where: { taskId: p.taskId, accountId: caller.id, ...(draft && observed(draft)) },
    });
    if (guarded && !result.count) stale();
    return result;
  }
  @Post('tasks/:taskId/versions')
  @Needs('task.edit', projectInAddress)
  async save(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: saveSchema }) input: z.infer<typeof saveSchema>,
    @Headers() headers: DraftHeaders,
  ) {
    await this.task(p);
    const draft = await this.matching(p.taskId, caller.id, headers);
    return saveTaskDraft(
      this.db,
      this.settings.gradingUrl,
      p,
      caller,
      input,
      draft,
      headers['if-match'] !== undefined,
    );
  }
  @Get('task-versions/:versionId/validation')
  @Needs('task.view', projectInAddress)
  async validation(@Param() p: VersionAddress, @CurrentCaller() caller: Caller) {
    const version = await this.version(p);
    const v = version.validation;
    const memory = readContent(version).steps.some((s) => s.session > 1)
      ? await memoryCheck(this.db, p.versionId)
      : null;
    if (!v && !memory?.trialIds?.length) return null;
    const result = validationSchema.parse(
      v ?? { versionId: p.versionId, state: 'waiting', checks: [] },
    );
    if (memory) result.checks.push(memory);
    if (hidden(caller, p.projectId)) for (const check of result.checks) check.grade = null;
    return {
      ...result,
      ...(result.checks.some((c) => c.judgeCalibrated !== undefined)
        ? { judgeCalibrated: result.checks.every((c) => c.judgeCalibrated !== false) }
        : {}),
      answersHidden: hidden(caller, p.projectId),
    };
  }
  @Post('task-versions/:versionId/validation')
  @Needs('task.edit', projectInAddress)
  async validate(@Param() p: VersionAddress) {
    const version = await this.version(p);
    const versionId = version.id;
    const content = readContent(version);
    if ([...content.steps, content].some((a) => a.criteria.length))
      await admitSpend(this.db, p.projectId);
    return this.db.taskValidation.upsert({
      where: { versionId },
      create: { versionId },
      update: { state: 'waiting', checks: [], oracle: Prisma.DbNull },
      omit: { oracle: true },
    });
  }
  @Post('task-versions/:versionId/ready')
  @Needs('task.edit', projectInAddress)
  async ready(@Param() p: VersionAddress) {
    const { taskId, id: versionId, number } = await this.version(p);
    return this.db.$transaction(async (tx) => {
      await lockTask(tx, taskId);
      const t = await this.task({ ...p, taskId }, tx);
      const validation = await tx.taskValidation.findUnique({ where: { versionId } });
      if (
        t.versions.find((v) => v.id === versionId)?.state?.state !== 'draft' ||
        t.reviewMode !== 'none' ||
        validation?.state !== 'passed' ||
        t.versions.some((v) => v.number > number && inUseStates.includes(v.state?.state ?? ''))
      )
        throw new ConflictException('Finish validation and review before use.');
      await tx.taskVersionState.updateMany({
        where: {
          version: { taskId, number: { lt: number } },
          state: { in: inUseStates },
        },
        data: { state: 'replaced' },
      });
      return tx.taskVersionState.update({
        where: { versionId },
        data: {
          state: 'not_reviewed',
          review: {
            state: 'not_reviewed',
            label:
              t.versions.find((v) => v.id === versionId)?.source === 'shipped'
                ? 'came with the platform'
                : 'not reviewed',
            mode: 'none',
            dismissed: [],
          },
        },
      });
    });
  }
}

export async function saveTaskDraft(
  db: Database,
  gradingUrl: string,
  p: Address,
  caller: Caller,
  input: z.infer<typeof saveSchema>,
  draft: TaskDraft,
  guarded = false,
) {
  const problems: Problem[] = [];
  const { measures } = await db.task.findUniqueOrThrow({
    where: { id: p.taskId },
    select: { measures: true },
  });
  const c = await inspect(draft.content, gradingUrl, problems, measureSchema.parse(measures));
  if (!c || problems.length) refuse(problems);
  return db.$transaction(async (tx) => {
    await lockTask(tx, p.taskId);
    const t =
      (await tx.task.findUnique({ where: { id: p.taskId, projectId: p.projectId }, include })) ??
      missing();
    if (t.measures !== measures)
      throw new ConflictException('Task tags changed. Review the draft.');
    const latest = t.versions[0];
    if ((latest?.id ?? null) !== input.basedOnVersionId)
      throw new ConflictException({
        message: 'A newer version was saved.',
        versionId: latest?.id ?? null,
      });
    const { count } = await tx.taskDraft.deleteMany({
      where: {
        ...observed(draft),
        taskId: t.id,
        accountId: caller.id,
      },
    });
    if (!count && guarded) stale();
    if (!count) throw new ConflictException('The draft changed.');
    const v = await tx.taskVersion.create({
      data: {
        taskId: t.id,
        authorId: caller.id,
        savedById: caller.id,
        startedFromId: draft.basedOnVersionId ?? latest?.id ?? null,
        number: (latest?.number ?? 0) + 1,
        source: draft.source,
        note: input.note,
        ...snapshot(c),
        state: { create: {} },
      },
      include: { state: true },
    });
    if (latest)
      await resultsAffected(
        tx,
        { runs: { some: { trials: { some: { taskVersion: { taskId: t.id } } } } } },
        t.name + ' has a new task version.',
      );
    return show(t, v, caller, false);
  });
}
