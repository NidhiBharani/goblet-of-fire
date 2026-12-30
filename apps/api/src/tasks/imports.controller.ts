import {
  ConflictException,
  Controller,
  Get,
  Header,
  Inject,
  StreamableFile,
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
import { folders, importFolder, upload } from './folders.js';
import { readTaskFolder } from './read-folder.js';
import { importPreviewSchema } from './task.schema.js';
import { makeTask } from './tasks.controller.js';
import { readWorkbook } from './read-workbook.js';
import { workbook } from './workbook.js';
import { readContent, refuse, type Problem } from './versions.js';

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
  @Get('workbook')
  @Header('Cache-Control', 'private, no-store')
  @Needs(['task.edit', 'answer.view'], projectInAddress)
  async download(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: destination.omit({ confirm: true }) }) { taskSetId }: Destination,
  ) {
    const set = await this.db.taskSet.findUnique({
      where: { id: taskSetId, projectId, archivedAt: null },
      select: { taskIds: true },
    });
    if (!set) throw new NotFoundException('No such task set in this project.');
    const tasks = await this.db.task.findMany({
      where: { projectId, taskSetId, archivedAt: null },
      select: {
        id: true,
        key: true,
        name: true,
        focus: true,
        measures: true,
        reviewMode: true,
        drafts: { where: { accountId: caller.id }, select: { content: true } },
        versions: { orderBy: { number: 'desc' }, take: 1 },
      },
    });
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const data = await workbook(
      set.taskIds.flatMap((id) => {
        const task = byId.get(id);
        if (!task) return [];
        const version = task.versions[0];
        const content = task.drafts[0]?.content ?? (version && readContent(version));
        return content ? [{ ...task, content }] : [];
      }),
    );
    return new StreamableFile(data, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="tasks.xlsx"',
    });
  }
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
  // Keep the existing route for privately mounted imports. New drafts are user imports.
  @Post('shipped')
  @Needs(['task.edit', 'answer.view'], projectInAddress)
  async shipped(
    @Param('projectId') id: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: destination }) target: Destination,
  ) {
    const files = this.settings.tasksFolder ? await importFolder(this.settings.tasksFolder) : [];
    return this.import(id, caller.id, files, 'folder', target);
  }
  private async import(
    projectId: string,
    accountId: string,
    files: Awaited<ReturnType<typeof upload>>,
    source: 'imported' | 'folder',
    { taskSetId, confirm }: Destination,
  ) {
    const problems: Problem[] = [];
    const first = files[0];
    const excel = files.length === 1 && first && first.path.toLowerCase().endsWith('.xlsx');
    const parsed = excel
      ? await readWorkbook(first.data, taskSetId, this.settings.gradingUrl, problems)
      : [];
    const groups = folders(excel ? [] : files, problems);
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
            where: { projectId, taskSetId, key: { in: parsed.map((p) => p.meta.key) } },
            select: {
              id: true,
              key: true,
              name: true,
              measures: true,
              focus: true,
              reviewMode: true,
              archivedAt: true,
              drafts: { where: { accountId } },
              versions: { orderBy: { number: 'desc' }, take: 1, select: { id: true } },
            },
            orderBy: { key: 'asc' },
          });
          for (const task of matches) {
            const file = excel ? 'Tasks · ' + task.key : task.key + '/task.yaml';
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
          const byKey = new Map(matches.map((task) => [task.key, task]));
          for (const { meta } of parsed) {
            const task = byKey.get(meta.key);
            if (
              task &&
              (task.versions.length || task.drafts.length) &&
              (task.measures !== meta.tags.measures ||
                task.focus !== meta.tags.focus ||
                task.name !== meta.name ||
                (meta.reviewMode && task.reviewMode !== meta.reviewMode))
            )
              problems.push({
                file: excel ? 'Tasks · ' + task.key : task.key + '/task.yaml',
                field: 'key',
                message: 'Change the name, tags or review mode of an existing task in the editor.',
              });
          }
          if (problems.length) refuse(problems);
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
              source: 'imported',
              basedOnVersionId: existing?.versions[0]?.id ?? null,
            };
            drafts.push(
              await tx.taskDraft.upsert({
                where: { taskId_accountId: { taskId, accountId } },
                omit: { oracleAdvice: true },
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
