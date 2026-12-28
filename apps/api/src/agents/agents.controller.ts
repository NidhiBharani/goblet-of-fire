import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { RecordedPages } from '../platform/demo.js';
import { byCreation, inProject } from '../profiles/versions.js';
import { projectInAddress } from '../projects/projects.controller.js';
import type { AgentSummary } from './agent.schema.js';

// Retain names for historical plans and recorded reports, even after archival.
const summary = { id: true, name: true } as const;

@Controller('projects/:projectId/agents')
export class AgentsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @RecordedPages()
  @Get()
  @Needs('deployment.view', projectInAddress)
  list(@Param('projectId') projectId: string): Promise<AgentSummary[]> {
    return this.database.agent.findMany({
      where: { projectId },
      select: summary,
      orderBy: byCreation,
    });
  }

  @Get(':id')
  @Needs('deployment.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
  ): Promise<AgentSummary> {
    const agent = await this.database.agent.findUnique({
      where: inProject(projectId, id),
      select: summary,
    });
    if (!agent) throw new NotFoundException();
    return agent;
  }
}
