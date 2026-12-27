import { recordActivity } from '../platform/activity.js';
import { PlatformCalls } from './platform-calls.js';
import { draftFromPages } from './web-draft.js';
import { webDraftSchema, newModelSchema, type ModelDetail } from './models.schema.js';
import { reported } from './proxy-link.js';
import { initialContent, families } from './versions.js';
import { ConflictException } from '@nestjs/common';
import { templateFor, syncModels } from './discovery.js';
import { SETTINGS, type Settings } from '../settings.js';
import {
  Query,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { editModelSchema, restoreSchema, type ModelAnswer } from './models.schema.js';
import {
  addVersion,
  checkedContent,
  describeVersion,
  lockedModel,
  withSaver,
  withVersion,
} from './versions.js';

@Controller('model-entries')
export class ModelsController {
  constructor(
    @Inject(PlatformCalls) private readonly calls: PlatformCalls,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Get()
  @Needs('model.view')
  async list(): Promise<ModelAnswer[]> {
    const sync = await this.database.modelSync.findUnique({ where: { id: 1 } });
    const models = await this.database.modelEntry.findMany({
      include: withVersion,
      orderBy: { name: 'asc' },
    });
    return models.flatMap(
      ({ id, name, state, currentVersion, warning, lastSeenAt }): ModelAnswer[] => {
        if (!currentVersion) return [];
        const { family } = currentVersion;
        return [
          {
            id,
            name,
            state,
            family,
            match: state === 'retired' ? 'retired' : family ? 'matched' : 'needs_registration',
            warning,
            currentVersion: describeVersion(currentVersion),
            lastSeenAt: lastSeenAt?.toISOString() ?? null,
            lastSyncedAt: sync?.lastSyncedAt.toISOString() ?? null,
          },
        ];
      },
    );
  }

  @Post()
  @Needs('model.manage')
  async add(
    @Body({ schema: newModelSchema }) input: z.infer<typeof newModelSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    const id = await this.database.$transaction(async (tx) => {
      const { name, reason } = input;
      const inserted = await tx.modelEntry.createManyAndReturn({
        data: [{ name, state: 'draft' }],
        skipDuplicates: true,
      });
      const model = inserted[0];
      if (!model) throw new ConflictException('This proxy name already has a model entry.');
      const content = initialContent(await families(tx), name);
      await addVersion(tx, model, content, reason, caller.id);
      return model.id;
    });
    return this.read(id);
  }

  @Post('sync')
  @Needs('model.manage')
  async sync() {
    await syncModels(this.database, this.settings);
    return this.list();
  }

  @Get(':id')
  @Needs('model.view')
  async detail(@Param('id') id: string, @CurrentCaller() caller: Caller): Promise<ModelDetail> {
    const entry = await this.read(id);
    const scope = caller.admin ? {} : { projectId: { in: caller.roles.map((r) => r.projectId) } };
    const configs = await this.database.config.findMany({
      where: { ...scope, versions: { some: { modelEntryId: id } } },
      select: { name: true, id: true, projectId: true },
    });
    const runs = await this.database.run.findMany({
      where: { ...scope, configVersion: { modelEntryId: id } },
      select: { id: true, number: true, projectId: true, experimentId: true },
    });
    return { ...entry, configs, runs, requiresRescore: false };
  }

  private async read(id: string) {
    const entry = (await this.list()).find((m) => m.id === id);
    if (!entry) throw new NotFoundException();
    return entry;
  }

  @Get(':id/estimate')
  @Needs('model.view')
  async estimate(
    @Param('id') id: string,
    @Query('inputTokens', { schema: z.coerce.number().int().nonnegative() }) input: number,
    @Query('outputTokens', { schema: z.coerce.number().int().nonnegative() }) output: number,
  ) {
    const { inputPricePerMillion: a, outputPricePerMillion: b } = (await this.read(id))
      .currentVersion.content;
    if ((input && a === null) || (output && b === null)) return { estimate: 'unknown' };
    return { estimate: ((a ?? 0) * input + (b ?? 0) * output) / 1_000_000 };
  }

  @Post(':id/disable')
  @Needs('model.manage')
  async disable(@Param('id') id: string) {
    return this.database.$transaction(async (tx) => {
      const model = await lockedModel(tx, id);
      if (model.state === 'retired')
        throw new ConflictException('A retired model is already unavailable.');
      await tx.modelEntry.update({ where: { id }, data: { state: 'disabled' } });
      const configs = await tx.config.findMany({
        where: { versions: { some: { modelEntryId: id } } },
        select: { name: true, id: true, projectId: true },
      });
      return { configs };
    });
  }

  @Post(':id/web-drafts')
  @Needs('model.manage')
  async webDraft(
    @Param('id') id: string,
    @Body({ schema: webDraftSchema }) input: z.infer<typeof webDraftSchema>,
  ) {
    const model = await this.read(id);
    return draftFromPages(
      this.database,
      this.calls,
      id,
      model.currentVersion.id,
      await this.template(id),
      input,
    );
  }

  @Get(':id/template')
  @Needs('model.manage')
  async template(@Param('id') id: string) {
    if (!isId(id)) throw new NotFoundException();
    const model = await this.database.modelEntry.findUnique({ where: { id } });
    if (!model) throw new NotFoundException();
    return model.reported
      ? templateFor(reported.parse(model.reported), model.lastSeenAt ?? new Date())
      : initialContent([], model.name);
  }

  @Post(':id/approve')
  @Needs('model.manage')
  async approve(@CurrentCaller() caller: Caller, @Param('id') id: string) {
    await this.database.$transaction(async (tx) => {
      const model = await lockedModel(tx, id);
      if (model.state === 'retired')
        throw new ConflictException('A retired model cannot be approved.');
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'model_approved',
        targetKind: 'model',
        targetId: id,
        targetName: model.name,
      });
      await tx.modelEntry.update({ where: { id }, data: { state: 'approved', warning: null } });
    });
    return this.read(id);
  }

  @Get(':id/versions')
  @Needs('model.view')
  async history(@Param('id') id: string) {
    if (!isId(id)) throw new NotFoundException();
    const versions = await this.database.modelEntryVersion.findMany({
      where: { modelEntryId: id },
      orderBy: { number: 'desc' },
      include: withSaver,
    });
    if (!versions.length) throw new NotFoundException();
    return versions.map(describeVersion);
  }

  @Post(':id/versions')
  @Needs('model.manage')
  save(
    @Param('id') id: string,
    @Body({ schema: editModelSchema }) edit: z.infer<typeof editModelSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    const content = checkedContent(edit.content);
    return this.database.$transaction(async (tx) => {
      const model = await lockedModel(tx, id, edit.baseVersionId);
      const limit = content.maxOutputTokens;
      const setting = content.capabilities.settings.max_output_tokens;
      if (
        limit !== null &&
        (!setting ||
          setting.support === 'unknown' ||
          (setting.support === 'yes' && setting.max !== limit))
      ) {
        content.capabilities.settings.max_output_tokens = Object.assign(
          setting?.support === 'yes' ? setting : {},
          {
            support: 'yes' as const,
            type: 'integer' as const,
            min: setting?.min ?? 1,
            max: limit,
            source: 'Model entry',
          },
        );
      }
      if (limit === null && setting?.source === 'Model entry')
        content.capabilities.settings.max_output_tokens = { support: 'unknown', type: 'integer' };
      if (model.state === 'discovered')
        await tx.modelEntry.update({ where: { id }, data: { state: 'draft' } });
      return addVersion(tx, model, content, edit.reason, caller.id);
    });
  }

  @Post(':id/restore')
  @Needs('model.manage')
  restore(
    @Param('id') id: string,
    @Body({ schema: restoreSchema }) restore: z.infer<typeof restoreSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    return this.database.$transaction(async (tx) => {
      const model = await lockedModel(tx, id, restore.baseVersionId);
      const from = await tx.modelEntryVersion.findUnique({
        where: { id: restore.versionId, modelEntryId: id },
        include: withSaver,
      });
      if (!from) throw new NotFoundException();
      return addVersion(
        tx,
        model,
        describeVersion(from).content,
        restore.reason,
        caller.id,
        from.id,
      );
    });
  }
}
