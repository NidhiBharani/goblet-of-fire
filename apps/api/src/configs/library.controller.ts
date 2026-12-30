import { Controller, Get, Inject, Param } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { library } from './library.js';
import { versionUsage } from './version-usage.js';

@Controller('projects/:projectId')
export class LibraryController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get('library/:kind/:versionId/usage')
  @Needs('config.view', projectInAddress)
  usage(
    @Param('projectId') projectId: string,
    @Param('kind') kind: string,
    @Param('versionId') versionId: string,
    @CurrentCaller() caller: Caller,
  ) {
    return versionUsage(this.db, caller, projectId, kind, versionId);
  }

  @Get('library/:kind/archived')
  @Needs('config.view', projectInAddress)
  archived(@Param('projectId') projectId: string, @Param('kind') kind: string) {
    return library(this.db, projectId, kind).items();
  }
}
