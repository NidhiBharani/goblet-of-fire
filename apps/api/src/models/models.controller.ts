import { recordActivity } from '../platform/activity.js';
import { PlatformCalls } from './platform-calls.js';
import { draftFromPages } from './web-draft.js';
import { webDraftSchema, newModelSchema, type ModelDetail } from './models.schema.js';
import { reported } from './proxy-link.js';
import { initialContent, families } from './versions.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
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
import { CurrentCaller, usageScope, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import type { Prisma } from '../generated/prisma/client.js';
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
  list() {
    return this.entries();
  }

  private async entries(id?: string): Promise<ModelAnswer[]> {
    const sync = await this.database.modelSync.findUnique({ where: { id: 1 } });
    const models = await this.database.modelEntry.findMany({
      where: id ? { id } : {},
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
    const configs = await configsUsing(this.database, id, usageScope(caller, 'config.view'));
    const runs = await this.database.run.findMany({
      where: { ...usageScope(caller, 'experiment.view'), configVersion: { modelEntryId: id } },
      select: { id: true, number: true, projectId: true, experimentId: true },
    });
    return { ...entry, configs, runs, requiresRescore: false };
  }

  private async read(id: string) {
    if (!isId(id)) throw new NotFoundException();
    const [entry] = await this.entries(id);
    if (!entry) throw new NotFoundException();
    return entry;
  }

  @Get(':id/estimate')
  @Needs('model.view')
  async estimate(
    @Param('id') id: string,
    @Query('inputTokens', { schema: z.coerce.number().int().nonnegative() }) input: number,
    @Query('outputTokens', { schema: z.coerce.number().int().nonnegative() }) output: number,
    @Query('cachedInputTokens', { schema: z.coerce.number().int().nonnegative().default(0) })
    cached: number,
  ) {
    if (cached > input) throw new BadRequestException('Cached input exceeds total input.');
    const {
      inputPricePerMillion: a,
      cachedInputPricePerMillion: cache,
      outputPricePerMillion: b,
    } = (await this.read(id)).currentVersion.content;
    if ((input && a === null) || (output && b === null)) return { estimate: 'unknown' };
    return {
      estimate:
        ((a ?? 0) * (input - cached) + (cache ?? a ?? 0) * cached + (b ?? 0) * output) / 1_000_000,
    };
  }

  @Post(':id/disable')
  @Needs('model.manage')
  async disable(@Param('id') id: string) {
    return this.database.$transaction(async (tx) => {
      const model = await lockedModel(tx, id);
      if (model.state === 'retired')
        throw new ConflictException('A retired model is already unavailable.');
      await tx.modelEntry.update({ where: { id }, data: { state: 'disabled' } });
      const configs = await configsUsing(tx, id, {});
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

async function configsUsing(
  tx: Prisma.TransactionClient,
  modelEntryId: string,
  scope: ReturnType<typeof usageScope>,
) {
  const select = { name: true, id: true, projectId: true } as const;
  const configs = await tx.modelConfig.findMany({
    where: { ...scope, versions: { some: { modelEntryVersion: { modelEntryId } } } },
    select,
  });
  const legacy = await tx.config.findMany({
    where: { ...scope, versions: { some: { modelEntryId, modelConfigVersionId: null } } },
    select,
  });
  return [...configs, ...legacy];
}
