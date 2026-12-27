import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import type { Check } from '@goblet/contracts';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import type { Agent, Task } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { readChecks, readTaskParts } from './task-content.js';
import type {
  CheckAnswer,
  TaskSummary,
  TaskVersionAnswer,
  TaskVersionSummary,
} from './task.schema.js';
import { readTaskVersions } from './task-versions.js';

/** Shows tasks, with the expected value of every check (docs/prd/decisions-after-lock.md). */
@Controller('projects/:projectId')
export class TasksController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('tasks')
  @Needs('task.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<TaskSummary[]> {
    const tasks = await this.database.task.findMany({
      where: { projectId },
      include: { agent: true, versions: { orderBy: { number: 'desc' }, take: 1 } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return tasks.flatMap(({ versions, ...task }) =>
      versions.map(({ id, number, checks, networkPolicy, allowedDomains }) => ({
        versionId: id,
        number,
        ...describeTask(task),
        checkTypes: readChecks(checks).map(({ type }) => type),
        networkPolicy,
        allowedDomains,
      })),
    );
  }

  /** Each task's versions together. */
  @Get('task-versions')
  @Needs('task.view', projectInAddress)
  async versions(@Param('projectId') projectId: string): Promise<TaskVersionSummary[]> {
    return readTaskVersions(this.database, { task: { projectId } });
  }

  @Get('task-versions/:versionId')
  @Needs('task.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('versionId') id: string,
  ): Promise<TaskVersionAnswer> {
    const version = isId(id)
      ? await this.database.taskVersion.findUnique({
          where: { id, task: { projectId } },
          include: { task: { include: { agent: true } } },
        })
      : null;
    if (!version) throw new NotFoundException('This project has no such task version.');
    const { startingFiles, checks } = readTaskParts(version);
    return {
      versionId: version.id,
      number: version.number,
      ...describeTask(version.task),
      note: version.note,
      contentHash: version.contentHash,
      question: version.question,
      laterSessions: version.laterSessions,
      startingFiles,
      checks: checks.map(describe),
      networkPolicy: version.networkPolicy,
      allowedDomains: version.allowedDomains,
    };
  }
}

/** What every version of a task shares. */
function describeTask({ name, agent, focus, measures }: Task & { agent: Agent }) {
  return { name, agent: { id: agent.id, name: agent.name }, tags: { focus, measures } };
}

function describe(check: Check): CheckAnswer {
  const { name, type } = check;
  return {
    name,
    type,
    path: 'path' in check ? check.path : null,
    expected: 'pattern' in check ? check.pattern : 'expected' in check ? check.expected : null,
  };
}
