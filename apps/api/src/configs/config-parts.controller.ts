import { Controller, Get, Inject } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { readHarnessBuilds, readModelEntries } from './config-parts.js';
import type { HarnessBuildSummary, ModelEntrySummary } from './config.schema.js';

/** What a config can be made of. It is the same in every project. */
@Controller()
export class ConfigPartsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('harness-builds')
  @Needs('adapter.view')
  async listHarnessBuilds(): Promise<HarnessBuildSummary[]> {
    return readHarnessBuilds(this.database);
  }

  @Get('model-entries')
  @Needs('model.view')
  async listModelEntries(): Promise<ModelEntrySummary[]> {
    return readModelEntries(this.database);
  }
}
