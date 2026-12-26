import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  configSettingsSchema,
  type ConfigSummary,
  type ConfigVersionAnswer,
} from './config.schema.js';

const parts = { config: true, harnessBuild: true, modelEntry: true } as const;
type Version = Prisma.ConfigVersionGetPayload<{ include: typeof parts }>;

/** Shows configs. Nothing here makes or changes one. */
@Controller('projects/:projectId')
export class ConfigsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('configs')
  @Needs('config.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<ConfigSummary[]> {
    const configs = await this.database.config.findMany({
      where: { projectId },
      include: { versions: { include: parts, orderBy: { number: 'desc' }, take: 1 } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return configs.flatMap(({ versions }) => versions.map(summary));
  }

  @Get('config-versions/:versionId')
  @Needs('config.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('versionId') id: string,
  ): Promise<ConfigVersionAnswer> {
    const version = isId(id)
      ? await this.database.configVersion.findUnique({
          where: { id, config: { projectId } },
          include: parts,
        })
      : null;
    if (!version) throw new NotFoundException('This project has no such config version.');
    return {
      ...summary(version),
      note: version.note,
      contentHash: version.contentHash,
      settings: configSettingsSchema.parse(version.settings),
    };
  }
}

function summary({ id, number, config, harnessBuild, modelEntry }: Version): ConfigSummary {
  return {
    versionId: id,
    name: config.name,
    number,
    harness: { name: harnessBuild.name, version: harnessBuild.version },
    model: modelEntry.name,
  };
}
