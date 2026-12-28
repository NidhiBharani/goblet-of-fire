import { ForbiddenException, Body, Controller, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { keySchema } from '../tasks/task.schema.js';
import { checkTarget } from '../access/access.guard.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import type { ProjectPermission } from '../access/permissions.js';
import { Database } from '../database/database.js';
import { projectInAddress } from './projects.controller.js';
import {
  copySchema,
  copyVersionSchema,
  copyConfigSchema,
  type CopyDestination,
  type ConfigDestination,
} from './project.schema.js';
import { ProjectCopy } from './project-copy.js';

const copyTask = copySchema.extend({
  taskSetId: z.guid().toLowerCase(),
  key: keySchema.optional(),
});

@Controller('projects/:projectId')
export class CopiesController {
  constructor(@Inject(Database) private readonly database: Database) {}

  private async copy<T>(
    source: string,
    destination: CopyDestination,
    caller: Caller,
    permission: ProjectPermission | ProjectPermission[],
    make: (copy: ProjectCopy) => Promise<T>,
  ) {
    const target = await projectInAddress(destination, this.database);
    for (const grant of Array.isArray(permission) ? permission : [permission])
      checkTarget(caller, grant, target);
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

  @Post('task-versions/:versionId/copy')
  @Needs(['task.edit', 'answer.view', 'task.view'], projectInAddress)
  task(
    @Param('projectId') projectId: string,
    @Param('versionId') versionId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copyTask }) destination: z.infer<typeof copyTask>,
  ) {
    return this.copy(
      projectId,
      destination,
      caller,
      ['task.edit', 'answer.view', 'task.view'],
      (copy) => copy.task(versionId, destination.taskSetId, destination.key),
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

  @Post('model-configs/:id/copy')
  @Needs('config.view', projectInAddress)
  modelConfig(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copyConfigSchema }) destination: ConfigDestination,
  ) {
    return this.copy(projectId, destination, caller, 'config.edit', (copy) =>
      copy.modelConfig(id, destination),
    );
  }

  @Post('harness-configs/:id/copy')
  @Needs('config.view', projectInAddress)
  harnessConfig(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copyConfigSchema }) destination: ConfigDestination,
  ) {
    return this.copy(projectId, destination, caller, 'config.edit', (copy) =>
      copy.harnessConfig(id, destination, () => {
        checkTarget(caller, 'profile.edit', destination);
      }),
    );
  }

  @Post('skills/:id/copy')
  @Needs('config.view', projectInAddress)
  skill(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copyVersionSchema }) destination: z.infer<typeof copyVersionSchema>,
  ) {
    return this.copy(projectId, destination, caller, 'profile.edit', (copy) =>
      copy.skill(id, destination.versionId),
    );
  }

  @Post('seed-memories/:id/copy')
  @Needs('config.view', projectInAddress)
  seedMemory(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: copyVersionSchema }) destination: z.infer<typeof copyVersionSchema>,
  ) {
    return this.copy(projectId, destination, caller, 'profile.edit', (copy) =>
      copy.seedMemory(id, destination.versionId),
    );
  }
}
