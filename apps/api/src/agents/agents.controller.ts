import { Controller, Get, Inject, Param } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import type { AgentSummary } from './agent.schema.js';

/** Shows agents. Nothing here makes or changes one. */
@Controller('projects/:projectId')
export class AgentsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('agents')
  @Needs('agent.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<AgentSummary[]> {
    const agents = await this.database.agent.findMany({
      where: { projectId },
      include: { _count: { select: { tasks: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return agents.map(({ id, name, profileId, _count }) => ({
      id,
      name,
      profileId,
      taskCount: _count.tasks,
    }));
  }
}
