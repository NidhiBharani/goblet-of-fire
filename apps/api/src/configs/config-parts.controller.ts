import { Controller, Get, Inject } from '@nestjs/common';
import { available } from '../adapters/builds.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { HarnessBuildSummary, ModelEntrySummary } from './config.schema.js';

/** What a config can be made of. It is the same in every project. */
@Controller()
export class ConfigPartsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('harness-builds')
  @Needs('adapter.view')
  async listHarnessBuilds(): Promise<HarnessBuildSummary[]> {
    const builds = await this.database.harnessBuild.findMany({
      select: { id: true, name: true, version: true, status: true },
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return builds
      .filter(({ status }) => available(status))
      .map(({ id, name, version }) => ({ id, name, version }));
  }

  @Get('model-entries')
  @Needs('model.view')
  async listModelEntries(): Promise<ModelEntrySummary[]> {
    return this.database.modelEntry.findMany({
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }
}
