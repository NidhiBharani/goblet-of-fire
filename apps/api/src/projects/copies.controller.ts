import { ForbiddenException, Body, Controller, Inject, Param, Post } from '@nestjs/common';
import { checkTarget } from '../access/access.guard.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import type { ProjectPermission } from '../access/permissions.js';
import { Database } from '../database/database.js';
import { projectInAddress } from './projects.controller.js';
import { copySchema, type CopyDestination } from './project.schema.js';
import { ProjectCopy } from './project-copy.js';

@Controller('projects/:projectId')
export class CopiesController {
  constructor(@Inject(Database) private readonly database: Database) {}

  private async copy<T>(
    source: string,
    destination: CopyDestination,
    caller: Caller,
    permission: ProjectPermission,
    make: (copy: ProjectCopy) => Promise<T>,
  ) {
    checkTarget(caller, permission, await projectInAddress(destination, this.database));
    if (
      !(await this.database.project.findFirst({
        where: { id: destination.projectId, archivedAt: null, demo: false },
      }))
    )
      throw new ForbiddenException();
    return this.database.$transaction((tx) =>
      make(new ProjectCopy(tx, source, destination.projectId, caller.id)),
    );
  }

  @Post('configs/:id/copy')
  @Needs('config.view', projectInAddress)
  config(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copySchema }) destination: CopyDestination,
  ) {
    return this.copy(projectId, destination, caller, 'config.edit', (copy) => copy.config(id));
  }

  @Post('profiles/:id/copy')
  @Needs('config.view', projectInAddress)
  profile(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copySchema }) destination: CopyDestination,
  ) {
    return this.copy(projectId, destination, caller, 'profile.edit', (copy) => copy.profile(id));
  }

  @Post('skills/:id/copy')
  @Needs('config.view', projectInAddress)
  skill(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copySchema }) destination: CopyDestination,
  ) {
    return this.copy(projectId, destination, caller, 'profile.edit', (copy) => copy.skill(id));
  }

  @Post('seed-memories/:id/copy')
  @Needs('config.view', projectInAddress)
  seedMemory(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copySchema }) destination: CopyDestination,
  ) {
    return this.copy(projectId, destination, caller, 'profile.edit', (copy) => copy.seedMemory(id));
  }

  @Post('agents/:id/copy')
  @Needs('agent.view', projectInAddress)
  agent(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copySchema }) destination: CopyDestination,
  ) {
    return this.copy(projectId, destination, caller, 'agent.edit', (copy) => copy.agent(id));
  }
}
