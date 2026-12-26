import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import { z } from 'zod';
import { Needs, type FindTarget } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { ProjectAnswer } from './project.schema.js';

/** For routes with the project's id in their address, as `:projectId`. */
export const projectInAddress: FindTarget = async ({ projectId }, database) => {
  // PostgreSQL fails on an id that is not one.
  if (!z.guid().safeParse(projectId).success) return undefined;
  const project = await database.project.findUnique({ where: { id: projectId ?? '' } });
  return project ? { projectId: project.id, ownerId: project.createdById } : undefined;
};

@Controller('projects')
export class ProjectsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get(':projectId')
  @Needs('project.view', projectInAddress)
  async read(@Param('projectId') id: string): Promise<ProjectAnswer> {
    const project = await this.database.project.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException('There is nothing here.');
    return project;
  }
}
