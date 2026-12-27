import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { describeVersion, readConfigVersions, versionParts } from './config-versions.js';
import type { ConfigSummary, ConfigVersionAnswer } from './config.schema.js';

/** Shows configs. Nothing here makes or changes one. */
@Controller('projects/:projectId')
export class ConfigsController {
  constructor(@Inject(Database) private readonly database: Database) {}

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
