import { Controller, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { folders, shipped, upload } from './folders.js';
import { readTaskFolder } from './read-folder.js';
import { makeTask } from './tasks.controller.js';
import { refuse, type Problem } from './versions.js';

@Controller('projects/:projectId/task-imports')
export class ImportsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  @Post()
  @Needs('task.edit', projectInAddress)
  async upload(
    @Param('projectId') id: string,
    @CurrentCaller() caller: Caller,
    @Req() req: Request,
  ) {
    return this.import(id, caller.id, await upload(req), 'imported');
  }
  @Post('shipped')
  @Needs('task.edit', projectInAddress)
  async shipped(@Param('projectId') id: string, @CurrentCaller() caller: Caller) {
    return this.import(id, caller.id, await shipped(this.settings.tasksFolder), 'shipped');
  }
  private async import(
    projectId: string,
    accountId: string,
    files: Awaited<ReturnType<typeof upload>>,
    source: string,
  ) {
    const problems: Problem[] = [];
    const agents = new Map(
      (await this.db.agent.findMany({ where: { projectId, archivedAt: null } })).map((a) => [
        a.name,
        a.id,
      ]),
    );
    const parsed: NonNullable<Awaited<ReturnType<typeof readTaskFolder>>>[] = [];
    const groups = folders(files, problems);
    for (const [key, group] of groups) {
      const issues: Problem[] = [];
      const task = await readTaskFolder(key, group, agents, this.settings.gradingUrl, issues);
      problems.push(
        ...issues.map((i) => ({ ...i, file: groups.size > 1 ? key + '/' + i.file : i.file })),
      );
      if (task) parsed.push(task);
    }
    if (problems.length) refuse(problems);
    return this.db.$transaction(async (tx) => {
      const drafts = [];
      for (const { meta, content } of parsed) {
        const task =
          (await tx.task.findUnique({
            where: { taskSetId_key: { taskSetId: projectId, key: meta.key } },
          })) ?? (await makeTask(tx, projectId, accountId, meta));
        const taskId = task.id;
        const last = await tx.taskVersion.findFirst({
          where: { taskId },
          orderBy: { number: 'desc' },
        });
        const data = { content: toJson(content), source, basedOnVersionId: last?.id ?? null };
        drafts.push(
          await tx.taskDraft.upsert({
            where: { taskId_accountId: { taskId, accountId } },
            create: { taskId, accountId, ...data },
            update: data,
          }),
        );
      }
      return drafts;
    });
  }
}
