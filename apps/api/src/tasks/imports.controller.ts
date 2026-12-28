import {
  ConflictException,
  Controller,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { contentHash } from '../content-hash.js';
import { Prisma } from '../generated/prisma/client.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { folders, shipped, upload } from './folders.js';
import { readTaskFolder } from './read-folder.js';
import { importPreviewSchema } from './task.schema.js';
import { makeTask } from './tasks.controller.js';
import { refuse, type Problem } from './versions.js';

const destination = z.strictObject({ taskSetId: z.guid(), confirm: z.string().optional() });
type Destination = z.infer<typeof destination>;

function changed(): never {
  throw new ConflictException('The import or a draft changed. Preview again before importing.');
}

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
    @Query({ schema: destination }) target: Destination,
  ) {
    return this.import(id, caller.id, await upload(req), 'imported', target);
  }
  @Post('shipped')
  @Needs('task.edit', projectInAddress)
  async shipped(
    @Param('projectId') id: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: destination }) target: Destination,
  ) {
    return this.import(id, caller.id, await shipped(this.settings.tasksFolder), 'shipped', target);
  }
  private async import(
    projectId: string,
    accountId: string,
    files: Awaited<ReturnType<typeof upload>>,
    source: string,
    { taskSetId, confirm }: Destination,
  ) {
    const problems: Problem[] = [];
    const parsed: NonNullable<Awaited<ReturnType<typeof readTaskFolder>>>[] = [];
    const groups = folders(files, problems);
    for (const [key, group] of groups) {
      const issues: Problem[] = [];
      const task = await readTaskFolder(key, group, taskSetId, this.settings.gradingUrl, issues);
      problems.push(
        ...issues.map((i) => ({ ...i, file: groups.size > 1 ? key + '/' + i.file : i.file })),
      );
      if (task) parsed.push(task);
    }
    return this.db
      .$transaction(
        async (tx) => {
          const set = await tx.taskSet.findUnique({
            where: { id: taskSetId, projectId, archivedAt: null },
          });
          if (!set) throw new NotFoundException('No such task set in this project.');
          const matches = await tx.task.findMany({
            where: { projectId, taskSetId, key: { in: [...groups.keys()] } },
            select: {
              id: true,
              key: true,
              name: true,
              archivedAt: true,
              drafts: { where: { accountId } },
              versions: { orderBy: { number: 'desc' }, take: 1, select: { id: true } },
            },
            orderBy: { key: 'asc' },
          });
          for (const task of matches) {
            const file = task.key + '/task.yaml';
            if (task.archivedAt)
              problems.push({
                file,
                field: 'key',
                message: 'This key belongs to an archived task. Restore it or choose another key.',
              });
            else if (!task.versions.length && !task.drafts.length)
              problems.push({
                file,
                field: 'key',
                message: 'This key is unavailable in the selected set. Choose another key.',
              });
          }
          if (problems.length) refuse(problems);
          const byKey = new Map(matches.map((task) => [task.key, task]));
          const items = parsed.map(({ meta }) => {
            const task = byKey.get(meta.key);
            return {
              action: task ? 'update' : 'create',
              key: meta.key,
              name: task?.name ?? meta.name,
              taskId: task?.id ?? null,
              hasDraft: !!task?.drafts.length,
              basedOnVersionId: task?.versions[0]?.id ?? null,
            };
          });
          // Bind confirmation to the files and the caller’s current draft, even if only its content changed.
          const token = contentHash({ accountId, taskSetId, source, parsed, matches });
          if (confirm === undefined) return importPreviewSchema.parse({ taskSetId, token, items });
          if (confirm !== token) changed();
          const drafts = [];
          for (const { meta, content } of parsed) {
            const existing = byKey.get(meta.key);
            const taskId = existing?.id ?? (await makeTask(tx, projectId, accountId, meta)).id;
            const data = {
              content: toJson(content),
              source,
              basedOnVersionId: existing?.versions[0]?.id ?? null,
            };
            drafts.push(
              await tx.taskDraft.upsert({
                where: { taskId_accountId: { taskId, accountId } },
                create: { taskId, accountId, ...data },
                update: data,
              }),
            );
          }
          return drafts;
        },
        { isolationLevel: 'Serializable' },
      )
      .catch((err: unknown) => {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2002', 'P2034'].includes(err.code)
        )
          changed();
        throw err;
      });
  }
}
