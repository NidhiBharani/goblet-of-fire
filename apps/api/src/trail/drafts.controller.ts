import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { canViewAnswers, CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { checkTarget } from '../access/access.guard.js';
import {
  createModelConfig,
  createHarnessConfig,
  modelAvailabilityWarning,
} from '../configs/components.js';
import { modelConfigChangeSchema, harnessConfigChangeSchema } from '../configs/config.schema.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { modelContentSchema } from '../models/models.schema.js';
import { addVersion, checkedContent, lockedModel } from '../models/versions.js';
import { seedMemoryChangeSchema, skillUploadSchema } from '../profiles/profile.schema.js';
import { saveSeedMemory } from '../profiles/seed-memories.js';
import { saveSkill } from '../profiles/skills.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { versionContent } from '../tasks/task.schema.js';
import { saveTaskDraft } from '../tasks/tasks.controller.js';
import { differences, effect, identity, type SourceVersion } from './differences.js';
import { find, grants, newestFirst, replies, replyCount, source } from './sources.js';
import {
  draftBody,
  editable,
  saveDraft,
  startDraft,
  type Draft,
  type Review,
} from './trail.schema.js';

const edit = {
  model_config: 'config.edit',
  harness_config: 'config.edit',
  model_entry: 'model.manage',
  seed_memory: 'profile.edit',
  skill: 'profile.edit',
  task: 'task.edit',
} as const;
type Address = { projectId: string; draftId: string };
function checked<T>(schema: z.ZodType<T>, input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    throw new BadRequestException('Complete the draft before reviewing or saving it.');
  return parsed.data;
}
@Controller('projects/:projectId/drafts')
export class DraftsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  private async describe(
    row: { id: string; basedOnVersionId: string | null; content: unknown } & (
      { taskId: string } | { itemId: string; kind: string }
    ),
  ): Promise<Draft> {
    const kind = 'taskId' in row ? 'task' : editable.parse(row.kind);
    const content = draftBody.parse(row.content);
    const entry =
      kind === 'model_config' && isId(content.modelEntryVersionId)
        ? await this.db.modelEntryVersion.findUnique({
            where: { id: content.modelEntryVersionId },
            select: { modelEntryId: true, modelEntry: { select: { name: true, state: true } } },
          })
        : null;
    const warning = entry && modelAvailabilityWarning(entry.modelEntry);
    return {
      id: row.id,
      ...(entry && { modelEntryId: entry.modelEntryId }),
      kind,
      itemId: 'taskId' in row ? row.taskId : row.itemId,
      basedOnVersionId: row.basedOnVersionId,
      content,
      warnings: warning ? [warning] : [],
    };
  }
  private checkEdit(caller: Caller, projectId: string, kind: Draft['kind']) {
    checkTarget(caller, edit[kind], { projectId });
    if (kind === 'task') checkTarget(caller, 'answer.view', { projectId });
  }
  @Post()
  @Needs('project.view', projectInAddress)
  async start(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: startDraft }) input: z.infer<typeof startDraft>,
  ) {
    const { kind, fromVersionId: basedOnVersionId } = input;
    this.checkEdit(caller, projectId, kind);
    const v = find(await source(this.db, projectId, kind), basedOnVersionId);
    const { itemId } = v,
      accountId = caller.id;
    const data = { basedOnVersionId, content: draftBody.parse(v.content) };
    if (kind === 'task') {
      const key = { taskId: itemId, accountId },
        fields = { ...data, source: 'written' };
      return this.describe(
        await this.db.taskDraft.upsert({
          where: { taskId_accountId: key },
          create: { ...key, ...fields },
          update: fields,
        }),
      );
    }
    const key = { projectId, accountId, kind, itemId };
    return this.describe(
      await this.db.versionDraft.upsert({
        where: { projectId_accountId_kind_itemId: key },
        create: { ...key, ...data },
        update: data,
      }),
    );
  }
  @Get()
  @Needs('project.view', projectInAddress)
  async list(@Param('projectId') projectId: string, @CurrentCaller() caller: Caller) {
    const held = grants(caller, projectId),
      accountId = caller.id;
    const rows = await this.db.versionDraft.findMany({
      where: { accountId, projectId, kind: { in: editable.options.filter((k) => held[edit[k]]) } },
    });
    const tasks =
      held['task.edit'] === 'yes' && canViewAnswers(caller, projectId)
        ? await this.db.taskDraft.findMany({ where: { accountId, task: { projectId } } })
        : [];
    return Promise.all([...rows, ...tasks].map((row) => this.describe(row)));
  }
  @Get(':draftId')
  @Needs('project.view', projectInAddress)
  async read(@Param() { draftId: id, projectId }: Address, @CurrentCaller() caller: Caller) {
    if (!isId(id)) throw new NotFoundException();
    const accountId = caller.id;
    const row =
      (await this.db.versionDraft.findFirst({
        where: { id, accountId, projectId, kind: { in: editable.options } },
      })) ?? (await this.db.taskDraft.findFirst({ where: { id, accountId, task: { projectId } } }));
    if (!row) throw new NotFoundException();
    const draft = await this.describe(row);
    this.checkEdit(caller, projectId, draft.kind);
    return draft;
  }
  @Put(':draftId')
  @Needs('project.view', projectInAddress)
  async put(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: draftBody }) content: z.infer<typeof draftBody>,
  ) {
    const { id, kind } = await this.read(p, caller);
    const where = { id, accountId: caller.id };
    const result =
      kind === 'task'
        ? await this.db.taskDraft.updateMany({ where, data: { content } })
        : await this.db.versionDraft.updateMany({ where, data: { content } });
    if (!result.count) throw new NotFoundException();
    return this.read(p, caller);
  }
  @Delete(':draftId')
  @Needs('project.view', projectInAddress)
  async discard(@Param() p: Address, @CurrentCaller() caller: Caller) {
    const { id, kind } = await this.read(p, caller);
    const where = { id, accountId: caller.id };
    return kind === 'task'
      ? this.db.taskDraft.deleteMany({ where })
      : this.db.versionDraft.deleteMany({ where });
  }
  @Get(':draftId/review')
  @Needs('project.view', projectInAddress)
  async review(@Param() p: Address, @CurrentCaller() caller: Caller): Promise<Review> {
    const { kind, itemId, basedOnVersionId, content, warnings } = await this.read(p, caller);
    const rows = (await source(this.db, p.projectId, kind))
      .filter((v) => v.itemId === itemId)
      .sort(newestFirst);
    const latest = rows[0],
      base = basedOnVersionId ? find(rows, basedOnVersionId) : undefined;
    const next: SourceVersion = {
      kind,
      itemId,
      content,
      versionId: p.draftId,
      number: null,
      itemName: '',
      at: '',
      savedById: caller.id,
      startedFromId: basedOnVersionId,
      reason: null,
    };
    if (kind === 'model_config')
      next.content = checked(
        modelConfigChangeSchema.omit({ reason: true, baseVersionId: true, basedOnVersionId: true }),
        content,
      );
    if (kind === 'harness_config')
      next.content = checked(
        harnessConfigChangeSchema.omit({
          reason: true,
          baseVersionId: true,
          basedOnVersionId: true,
        }),
        content,
      );
    if (kind === 'task') next.content = checked(versionContent, content);
    const changes = differences(latest, next, true);
    const count = kind === 'task' ? replyCount(rows, await replies(this.db, p.projectId), next) : 0;
    return {
      differences: changes,
      effect: effect(kind, latest ? changes : [], count),
      warnings,
      newer:
        latest && latest.versionId !== basedOnVersionId
          ? { version: identity(latest), differences: differences(base, latest, true) }
          : null,
    };
  }
  @Post(':draftId/save')
  @Needs('project.view', projectInAddress)
  async save(
    @Param() p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: saveDraft }) input: z.infer<typeof saveDraft>,
  ) {
    const { kind, id, itemId, basedOnVersionId, content } = await this.read(p, caller);
    const { projectId } = p,
      accountId = caller.id;
    const { reason, seenVersionId } = input;
    if (kind === 'task') {
      const row = await this.db.taskDraft.findFirst({
        where: { id, accountId, task: { projectId } },
      });
      if (!row) throw new NotFoundException();
      return saveTaskDraft(
        this.db,
        this.settings.gradingUrl,
        { projectId, taskId: itemId },
        caller,
        { note: reason, basedOnVersionId: seenVersionId },
        row,
      );
    }
    if (!seenVersionId || !basedOnVersionId)
      throw new ConflictException('Name the latest version.');
    const origin = { basedOnVersionId, seenVersionId };
    return this.db.$transaction(async (tx) => {
      const deleted = await tx.versionDraft.deleteMany({
        where: { id, accountId, projectId, basedOnVersionId, content: { equals: content } },
      });
      if (!deleted.count) throw new ConflictException('The draft changed.');
      switch (kind) {
        case 'model_config':
          return createModelConfig(tx, projectId, accountId, {
            ...checked(modelConfigChangeSchema, {
              ...content,
              reason,
              baseVersionId: seenVersionId,
            }),
            configId: itemId,
            basedOnVersionId,
          });
        case 'harness_config':
          return createHarnessConfig(tx, projectId, accountId, {
            ...checked(harnessConfigChangeSchema, {
              ...content,
              reason,
              baseVersionId: seenVersionId,
            }),
            configId: itemId,
            basedOnVersionId,
          });
        case 'skill':
          return saveSkill(
            tx,
            projectId,
            accountId,
            checked(skillUploadSchema, { ...content, reason }),
            itemId,
            origin,
          );
        case 'seed_memory':
          return saveSeedMemory(
            tx,
            projectId,
            accountId,
            checked(seedMemoryChangeSchema, { ...content, reason }),
            itemId,
            origin,
          );
        case 'model_entry': {
          const model = await lockedModel(tx, itemId, seenVersionId);
          if (model.state === 'discovered')
            await tx.modelEntry.update({ where: { id: itemId }, data: { state: 'draft' } });
          const version = await addVersion(
            tx,
            model,
            checkedContent(checked(modelContentSchema, content)),
            reason,
            accountId,
            basedOnVersionId,
          );
          return { ...version, versionId: version.id };
        }
      }
    });
  }
}
