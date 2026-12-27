import { Controller, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { folders, shipped, upload } from './folders.js';
import { newTaskSchema } from './task.schema.js';
import { makeTask } from './tasks.controller.js';
import { inspect, refuse, type Problem } from './versions.js';

const fields = z.record(z.string(), z.unknown());
function record(input: unknown) {
  return fields.safeParse(input).data ?? {};
}
function list(input: unknown) {
  return z.array(z.unknown()).safeParse(input).data ?? [];
}
function yaml(files: Map<string, string>, problems: Problem[]) {
  try {
    const doc = parseDocument(files.get('task.yaml') ?? '');
    if (doc.errors.length || doc.warnings.length) throw new Error();
    return fields.parse(doc.toJS({ maxAliasCount: 0 }));
  } catch {
    problems.push({
      file: 'task.yaml',
      field: 'document',
      message: 'Supply a valid YAML mapping.',
    });
    return {};
  }
}
async function read(
  key: string,
  files: Map<string, string>,
  agents: Map<string, string>,
  gradingUrl: string,
  problems: Problem[],
) {
  const data = record(yaml(files, problems));
  const issue = (file: string, field: string, message: string) =>
    problems.push({ file, field, message });
  if (data.key !== key) issue('task.yaml', 'key', 'Use the folder name as the key.');
  const meta = newTaskSchema.safeParse({
    key,
    name: data.name,
    agentId: agents.get(String(data.agent)),
    tags: data.tags,
    reviewMode: data.review_mode,
  });
  if (!meta.success)
    for (const fault of meta.error.issues)
      issue('task.yaml', fault.path.join('.').replace('agentId', 'agent'), fault.message);
  const under = (prefix: string) =>
    [...files]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, content]) => ({ path: path.slice(prefix.length), content }));
  const names = [...files.keys()].filter((n) => /^session_\d+\.md$/.test(n));
  if (names.length && files.has('prompt.md'))
    issue('prompt.md', 'sessions', 'Choose one prompt or numbered sessions.');
  const prompts = names.length
    ? names.map((_, i) => 'session_' + String(i + 1) + '.md')
    : ['prompt.md'];
  const sessions = prompts.map((file) => {
    const prompt = files.get(file)?.trim();
    if (!prompt) issue(file, 'prompt', 'Give a prompt.');
    return { prompt: prompt || 'Missing' };
  });
  const limits = record(data.limits);
  const network = record(data.network);
  const scoring = record(data.scoring);
  const checks = list(data.checks).map((raw, i) => {
    const x = record(raw);
    if (x.type !== 'unit_tests') return x;
    return {
      ...x,
      test_files: list(x.test_files).map((item) => {
        const path = z.string().safeParse(item).data ?? '';
        const file = 'graders/' + path;
        if (!files.has(file)) issue(file, `checks.${String(i)}.test_files`, 'Missing test file.');
        return { path, content: files.get(file) ?? '' };
      }),
    };
  });
  const content = await inspect(
    {
      sessions,
      startingFiles: under('files/'),
      networkPolicy: network.policy,
      allowedDomains: network.allowed_domains,
      limits: { steps: limits.steps, minutes: limits.minutes, memoryGb: limits.memory_gb },
      reasoning: data.reasoning,
      checks,
      criteria: data.criteria,
      passMark: data.pass_mark,
      scoring:
        scoring.rule === 'weighted'
          ? {
              rule: scoring.rule,
              passMark: scoring.pass_mark ?? scoring.passMark,
              rubricWeight: scoring.rubric_weight ?? scoring.rubricWeight,
            }
          : data.scoring,
      answer: {
        finalAnswer: files.get('solution/answer.md')?.trimEnd() ?? null,
        files: under('solution/files/'),
        removedFiles: files.get('solution/removed.txt')?.split(/\r?\n/).filter(Boolean) ?? [],
        goodReplies: under('replies/good/').map((x) => x.content),
        badReplies: under('replies/bad/').map((x) => x.content),
      },
    },
    gradingUrl,
    problems,
  );
  for (const problem of problems) {
    if (['limits.steps', 'limits.minutes'].includes(problem.field)) {
      const value = limits[problem.field.slice(7)];
      problem.message = 'Must be a whole number above zero. Found “' + String(value) + '”.';
    }
  }
  if (meta.success && content) return { meta: meta.data, content };
  return undefined;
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
      (await this.db.agent.findMany({ where: { projectId } })).map((a) => [a.name, a.id]),
    );
    const parsed: NonNullable<Awaited<ReturnType<typeof read>>>[] = [];
    const groups = folders(files, problems);
    for (const [key, group] of groups) {
      const issues: Problem[] = [];
      const task = await read(key, group, agents, this.settings.gradingUrl, issues);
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
          (await tx.task.findUnique({ where: { projectId_key: { projectId, key: meta.key } } })) ??
          (await makeTask(tx, projectId, accountId, meta));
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
