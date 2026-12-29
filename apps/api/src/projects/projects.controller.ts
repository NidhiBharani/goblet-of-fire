import { deleteEmptyProject } from './delete-project.js';
import { demoId, demoLabel } from '../platform/demo-id.js';
import { recordActivity } from '../platform/activity.js';
import { addStarters } from '../profiles/starters.js';
import {
  Body,
  Delete,
  HttpCode,
  Query,
  Post,
  Put,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { Needs, NeedsOnlySignIn, type FindTarget } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { CurrentCaller, platformGrants, projectGrants, type Caller } from '../access/caller.js';
import { explainSaveError } from './names.js';
import { projectNameSchema, type ProjectName, type ProjectAnswer } from './project.schema.js';

/** For routes with the project's id in their address, as `:projectId`. */
export const projectInAddress: FindTarget = async ({ projectId }, database) => {
  if (!isId(projectId)) return undefined;
  const project = await database.project.findUnique({ where: { id: projectId } });
  return project ? { projectId: project.id, ownerId: project.createdById } : undefined;
};

const summary = { demo: true, id: true, name: true, archivedAt: true, archivedById: true } as const;
function describe({
  archivedAt,
  demo,
  ...rest
}: Omit<ProjectAnswer, 'archivedAt'> & { archivedAt: Date | null }): ProjectAnswer {
  return {
    ...rest,
    ...(demo ? { demo: true, demoSource: demoLabel } : {}),
    archivedAt: archivedAt?.toISOString() ?? null,
  };
}

@Controller('projects')
export class ProjectsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get()
  @NeedsOnlySignIn()
  async list(
    @Query('archived') archived: unknown,
    @CurrentCaller() caller: Caller,
  ): Promise<ProjectAnswer[]> {
    const all = platformGrants(caller)['project.view'] === 'yes';
    const ids = caller.roles
      .map(({ projectId }) => projectId)
      .filter((id) => projectGrants(caller, id)['project.view'] === 'yes');
    return this.database.project
      .findMany({
        where: {
          ...(all ? {} : { id: { in: ids.length ? [...ids, demoId] : [] } }),
          ...(archived === 'true' ? {} : { archivedAt: null }),
        },
        select: summary,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      .then((rows) => rows.map(describe));
  }

  @Post()
  @Needs('project.manage')
  async create(
    @CurrentCaller() caller: Caller,
    @Body({ schema: projectNameSchema }) { name }: ProjectName,
  ): Promise<ProjectAnswer> {
    return this.database
      .$transaction(async (tx) => {
        const project = await tx.project.create({
          data: { name, createdById: caller.id },
          select: summary,
        });
        await addStarters(tx, project.id, caller.id);
        return project;
      })
      .then(describe)
      .catch(explainSaveError);
  }

  @Delete(':projectId')
  @HttpCode(204)
  @Needs('item.delete')
  remove(@Param('projectId') id: string, @CurrentCaller() caller: Caller) {
    return deleteEmptyProject(this.database, id, caller.id);
  }

  @Put(':projectId')
  @Needs('project.manage')
  async rename(
    @Param('projectId') id: string,
    @Body({ schema: projectNameSchema }) { name }: ProjectName,
  ): Promise<ProjectAnswer> {
    if (!isId(id)) throw new NotFoundException();
    return this.database.project
      .update({ where: { id }, data: { name }, select: summary })
      .then(describe)
      .catch(explainSaveError);
  }

  @Post(':projectId/archive')
  @Needs('project.manage')
  async archive(
    @Param('projectId') id: string,
    @CurrentCaller() caller: Caller,
  ): Promise<ProjectAnswer> {
    return this.setArchived(id, caller.id, caller.id);
  }

  @Post(':projectId/restore')
  @Needs('project.manage')
  async restore(
    @CurrentCaller() caller: Caller,
    @Param('projectId') id: string,
  ): Promise<ProjectAnswer> {
    return this.setArchived(id, caller.id, null);
  }

  private async setArchived(
    id: string,
    accountId: string,
    archivedById: string | null,
  ): Promise<ProjectAnswer> {
    if (!isId(id)) throw new NotFoundException();
    return this.database
      .$transaction(async (tx) => {
        const project = await tx.project.update({
          where: { id },
          data: { archivedAt: archivedById ? new Date() : null, archivedById },
          select: summary,
        });
        await recordActivity(tx, {
          accountId,
          action: archivedById ? 'item_archived' : 'item_restored',
          projectId: id,
          targetId: id,
          targetKind: 'project',
          targetName: project.name,
        });
        return project;
      })
      .then(describe)
      .catch(explainSaveError);
  }

  @Get(':projectId')
  @Needs('project.view', projectInAddress)
  async read(@Param('projectId') id: string): Promise<ProjectAnswer> {
    const project = await this.database.project.findUnique({
      where: { id },
      select: summary,
    });
    if (!project) throw new NotFoundException('There is nothing here.');
    return describe(project);
  }
}
