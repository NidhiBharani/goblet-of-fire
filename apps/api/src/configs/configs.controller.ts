import {
  Body,
  BadRequestException,
  Post,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { describeVersion, readConfigVersions, versionParts } from './config-versions.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { ExperimentLimitsStore, reasonOverLimit } from '../experiment-limits/experiment-limits.js';
import { createConfig } from './create-config.js';
import {
  newConfigSchema,
  type NewConfig,
  type ConfigSummary,
  type ConfigVersionAnswer,
} from './config.schema.js';

@Controller('projects/:projectId')
export class ConfigsController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore,
  ) {}

  @Get('configs')
  @Needs('config.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<ConfigSummary[]> {
    const configs = await this.database.config.findMany({
      where: { projectId },
      include: { versions: { include: versionParts, orderBy: { number: 'desc' }, take: 1 } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return configs.flatMap(({ versions }) => versions.map(describeVersion));
  }

  @Post('configs')
  @Needs('config.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: newConfigSchema }) input: NewConfig,
  ): Promise<ConfigVersionAnswer> {
    const { name, harnessBuildId, modelEntryId, settings, reason } = input;
    const [harnessBuild, modelEntry, limits] = await Promise.all([
      this.database.harnessBuild.findUnique({ where: { id: harnessBuildId } }),
      this.database.modelEntry.findUnique({ where: { id: modelEntryId } }),
      this.limits.read(),
    ]);
    if (!harnessBuild || !modelEntry)
      throw new BadRequestException(
        'Choose an installed harness build and an existing model entry.',
      );
    const over = reasonOverLimit(limits, 'tokensPerTrial', settings.tokenBudget);
    if (over) throw new BadRequestException(over);
    const config = await this.database.$transaction((tx) =>
      createConfig(tx, {
        projectId,
        createdById: caller.id,
        name,
        harnessBuild,
        modelEntry,
        settings,
        note: reason,
      }),
    );
    return this.latest(projectId, config.id);
  }

  @Get('configs/:configId')
  @Needs('config.view', projectInAddress)
  async latest(
    @Param('projectId') projectId: string,
    @Param('configId') configId: string,
  ): Promise<ConfigVersionAnswer> {
    const [version] = isId(configId)
      ? await readConfigVersions(this.database, { configId, config: { projectId } })
      : [];
    if (!version) throw new NotFoundException('This project has no such config.');
    return version;
  }

  @Get('config-versions')
  @Needs('config.view', projectInAddress)
  async listVersions(@Param('projectId') projectId: string): Promise<ConfigVersionAnswer[]> {
    return readConfigVersions(this.database, { config: { projectId } });
  }

  @Get('config-versions/:versionId')
  @Needs('config.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('versionId') id: string,
  ): Promise<ConfigVersionAnswer> {
    const [version] = isId(id)
      ? await readConfigVersions(this.database, { id, config: { projectId } })
      : [];
    if (!version) throw new NotFoundException('This project has no such config version.');
    return version;
  }
}
