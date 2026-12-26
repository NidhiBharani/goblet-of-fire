import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import type { Check } from '@goblet/contracts';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { readChecks, readTaskParts } from './task-content.js';
import type { CheckAnswer, TaskSummary, TaskVersionAnswer } from './task.schema.js';

/** Shows tasks, with the expected value of every check (docs/prd/decisions-after-lock.md). */
@Controller('projects/:projectId')
export class TasksController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('tasks')
  @Needs('task.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<TaskSummary[]> {
    const tasks = await this.database.task.findMany({
      where: { projectId },
      include: { versions: { orderBy: { number: 'desc' }, take: 1 } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return tasks.flatMap(({ name, versions }) =>
      versions.map(({ id, number, checks, networkPolicy }) => ({
        versionId: id,
        name,
        number,
        checkTypes: readChecks(checks).map(({ type }) => type),
        networkPolicy,
      })),
    );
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
          include: { task: true },
        })
      : null;
    if (!version) throw new NotFoundException('This project has no such task version.');
    const { startingFiles, checks } = readTaskParts(version);
    return {
      versionId: version.id,
      name: version.task.name,
      number: version.number,
      note: version.note,
      contentHash: version.contentHash,
      question: version.question,
      startingFiles,
      checks: checks.map(describe),
      networkPolicy: version.networkPolicy,
      allowedDomains: version.allowedDomains,
    };
  }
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
