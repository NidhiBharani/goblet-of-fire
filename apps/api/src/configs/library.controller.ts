import { Get, Controller, Inject, Param, Post } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, type FindTarget } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { library } from './library.js';
import { versionUsage } from './version-usage.js';
import { changeLibraryArchive, type Address } from './library-archive.js';

const target: FindTarget = async ({ projectId, kind, id }, db) => {
  if (kind && isId(projectId) && isId(id)) return (await library(db, projectId, kind).items(id))[0];
};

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

  @Post(':kind/:id/archive')
  @Needs('item.archive', target)
  archive(@Param() address: Address, @CurrentCaller() caller: Caller) {
    return this.db.$transaction((tx) => changeLibraryArchive(tx, address, caller, true));
  }

  @Post(':kind/:id/restore')
  @Needs('item.archive', target)
  restore(@Param() address: Address, @CurrentCaller() caller: Caller) {
    return this.db.$transaction((tx) => changeLibraryArchive(tx, address, caller, false));
  }
}
