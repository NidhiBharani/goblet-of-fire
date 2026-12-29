import { describeSkill } from '../profiles/skills.js';
import { describeSeedMemory } from '../profiles/seed-memories.js';
import { byCreation, detail } from '../profiles/versions.js';
import {
  Body,
  Get,
  NotFoundException,
  Controller,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  createModelConfig,
  createHarnessConfig,
  readModelConfigs,
  readHarnessConfigs,
} from './components.js';
import { resolveConfig } from './resolve-config.js';
import {
  newModelConfigSchema,
  newHarnessConfigSchema,
  configSelectionSchema,
  modelConfigChangeSchema,
  harnessConfigChangeSchema,
  type ModelConfigChange,
  type HarnessConfigChange,
  type ConfigSelection,
  type NewModelConfig,
  type NewHarnessConfig,
} from './config.schema.js';

@Controller('projects/:projectId')
export class ComponentsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get('skill-versions')
  @Needs('config.view', projectInAddress)
  async skills(@Param('projectId') projectId: string, @Query('history') history: unknown) {
    const skills = await this.db.skill.findMany({
      where: { projectId, ...(history === 'true' ? {} : { archivedAt: null, disabled: false }) },
      orderBy: byCreation,
      include: { versions: { orderBy: { number: 'desc' } } },
    });
    return skills.flatMap((skill) => skill.versions.map((v) => describeSkill(skill, v)));
  }

  @Get('seed-memory-versions')
  @Needs('config.view', projectInAddress)
  async memories(@Param('projectId') projectId: string, @Query('history') history: unknown) {
    const memories = await this.db.seedMemory.findMany({
      where: { projectId, ...(history === 'true' ? {} : { archivedAt: null, disabled: false }) },
      orderBy: byCreation,
      include: { versions: { orderBy: { number: 'desc' } } },
    });
    return memories.flatMap((seed) => seed.versions.map((v) => describeSeedMemory(seed, v)));
  }

  @Post('model-configs')
  @Needs('config.edit', projectInAddress)
  createModel(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: newModelConfigSchema }) input: NewModelConfig,
  ) {
    return this.db.$transaction((tx) => createModelConfig(tx, projectId, caller.id, input));
  }

  @Post('harness-configs')
  @Needs('config.edit', projectInAddress)
  createHarness(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: newHarnessConfigSchema }) input: NewHarnessConfig,
  ) {
    return this.db.$transaction((tx) => createHarnessConfig(tx, projectId, caller.id, input));
  }

  @Post('resolve-config')
  @Needs('config.view', projectInAddress)
  resolve(
    @Param('projectId') projectId: string,
    @Body({ schema: configSelectionSchema }) selection: ConfigSelection,
  ) {
    return this.db.$transaction((tx) => resolveConfig(tx, projectId, selection));
  }

  @Post('harness-configs/:configId/versions')
  @Needs('config.edit', projectInAddress)
  saveHarness(
    @Param('projectId') projectId: string,
    @Param('configId') configId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: harnessConfigChangeSchema }) input: HarnessConfigChange,
  ) {
    return this.db.$transaction((tx) =>
      createHarnessConfig(tx, projectId, caller.id, { ...input, configId }),
    );
  }

  @Get('harness-configs')
  @Needs('config.view', projectInAddress)
  harnessConfigs(@Param('projectId') projectId: string) {
    return readHarnessConfigs(this.db, projectId, { latest: true });
  }

  @Get('harness-configs/:configId')
  @Needs('config.view', projectInAddress)
  async harnessConfig(@Param('projectId') projectId: string, @Param('configId') configId: string) {
    return detail(await readHarnessConfigs(this.db, projectId, { configId }));
  }

  @Get('harness-config-versions')
  @Needs('config.view', projectInAddress)
  harnessVersions(@Param('projectId') projectId: string) {
    return readHarnessConfigs(this.db, projectId);
  }

  @Get('harness-config-versions/:versionId')
  @Needs('config.view', projectInAddress)
  async harnessVersion(
    @Param('projectId') projectId: string,
    @Param('versionId') versionId: string,
  ) {
    const [version] = await readHarnessConfigs(this.db, projectId, { versionId });
    if (!version) throw new NotFoundException();
    return version;
  }

  @Post('model-configs/:configId/versions')
  @Needs('config.edit', projectInAddress)
  saveModel(
    @Param('projectId') projectId: string,
    @Param('configId') configId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: modelConfigChangeSchema }) input: ModelConfigChange,
  ) {
    return this.db.$transaction((tx) =>
      createModelConfig(tx, projectId, caller.id, { ...input, configId }),
    );
  }

  @Get('model-configs')
  @Needs('config.view', projectInAddress)
  modelConfigs(@Param('projectId') projectId: string) {
    return readModelConfigs(this.db, projectId, { latest: true });
  }

  @Get('model-configs/:configId')
  @Needs('config.view', projectInAddress)
  async modelConfig(@Param('projectId') projectId: string, @Param('configId') configId: string) {
    return detail(await readModelConfigs(this.db, projectId, { configId }));
  }

  @Get('model-config-versions')
  @Needs('config.view', projectInAddress)
  modelVersions(@Param('projectId') projectId: string) {
    return readModelConfigs(this.db, projectId);
  }

  @Get('model-config-versions/:versionId')
  @Needs('config.view', projectInAddress)
  async modelVersion(@Param('projectId') projectId: string, @Param('versionId') versionId: string) {
    const [version] = await readModelConfigs(this.db, projectId, { versionId });
    if (!version) throw new NotFoundException();
    return version;
  }
}
