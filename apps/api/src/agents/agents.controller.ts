import { RecordedPages } from '../platform/demo.js';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { byCreation, inProject } from '../profiles/versions.js';
import { explainSaveError } from '../projects/names.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { agentChangeSchema, type AgentChange, type AgentSummary } from './agent.schema.js';

const summary = {
  id: true,
  archivedAt: true,
  ownerId: true,
  name: true,
  profileId: true,
  _count: { select: { tasks: { where: { archivedAt: null } } } },
} as const;

export function describeAgent({
  id,
  name,
  profileId,
  archivedAt,
  ownerId,
  _count: { tasks: taskCount },
}: Omit<AgentSummary, 'warning' | 'taskCount' | 'archivedAt'> & {
  archivedAt?: Date | null;
  _count: { tasks: number };
}): AgentSummary {
  return {
    id,
    name,
    profileId,
    ownerId,
    taskCount,
    ...(archivedAt ? { archivedAt: archivedAt.toISOString() } : {}),
    warning:
      taskCount < 10 ? 'This agent needs at least 10 main tasks for a verdict of its own.' : null,
  };
}

@Controller('projects/:projectId/agents')
export class AgentsController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @RecordedPages()
  @Get()
  @Needs('agent.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<AgentSummary[]> {
    const agents = await this.database.agent.findMany({
      where: { projectId, archivedAt: null },
      select: summary,
      orderBy: byCreation,
    });
    return agents.map(describeAgent);
  }

  @Get(':id')
  @Needs('agent.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
  ): Promise<AgentSummary> {
    const agent = await this.database.agent.findUnique({
      where: inProject(projectId, id),
      select: summary,
    });
    if (!agent) throw new NotFoundException();
    return describeAgent(agent);
  }

  @Post()
  @Needs('agent.edit', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: agentChangeSchema }) agent: AgentChange,
  ): Promise<AgentSummary> {
    await this.checkProfile(projectId, agent.profileId);
    return this.database.agent
      .create({
        data: { ...agent, projectId, createdById: caller.id, ownerId: caller.id },
        select: summary,
      })
      .then(describeAgent)
      .catch(explainSaveError);
  }

  @Put(':id')
  @Needs('agent.edit', projectInAddress)
  async change(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Body({ schema: agentChangeSchema }) agent: AgentChange,
  ): Promise<AgentSummary> {
    await this.checkProfile(projectId, agent.profileId);
    return this.database.agent
      .update({ where: inProject(projectId, id), data: agent, select: summary })
      .then(describeAgent)
      .catch(explainSaveError);
  }

  private async checkProfile(projectId: string, id: string) {
    const profile = await this.database.behaviourProfile.findUnique({
      where: { projectId, id, archivedAt: null },
    });
    if (!profile) throw new BadRequestException('This project has no such profile.');
  }
}
