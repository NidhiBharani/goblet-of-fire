import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { isGradeResult, parseTrialOutput } from '@goblet/contracts';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import type { AddedReply } from '../generated/prisma/client.js';

import { readContent } from '../tasks/versions.js';
import { filesOmitted, judgeEvidence } from './assessments.js';
import {
  replyEvidence,
  addReply,
  humanMarks,
  type AddedReplyAnswer,
  type ReplyCandidate,
} from './judge.schema.js';

function answer(row: AddedReply): AddedReplyAnswer {
  const { id, trialId, number, knownBad } = row;
  const {
    scope,
    trajectory,
    reply,
    files,
    content: { sessions, criteria },
    configVersionId,
    judge,
  } = replyEvidence.parse(row.evidence);
  const base = {
    id,
    trialId,
    number,
    knownBad,
    scope,
    trajectory,
    reply,
    files,
    sessions,
    criteria,
    marks: z.array(humanMarks.element).parse(row.marks),
  };
  return row.state === 'labelled'
    ? { ...base, state: 'labelled', hidden: false, judge, configVersionId }
    : { ...base, state: 'marking', hidden: true };
}

@Controller('calibration-replies')
export class AddedRepliesController {
  constructor(@Inject(Database) private readonly db: Database) {}
  private async available(trialId?: string) {
    const used = await this.db.addedReply.findMany({ select: { trialId: true } });
    const rows = await this.db.trial.findMany({
      where: {
        id: { notIn: used.map((r) => r.trialId), ...(trialId ? { equals: trialId } : {}) },
        project: { demo: false, archivedAt: null },
        configVersion: { config: { archivedAt: null } },
        taskVersion: {
          task: { archivedAt: null, taskSet: { archivedAt: null } },
        },
        OR: [{ runId: null }, { run: { experiment: { archivedAt: null } } }],
        crossCheckId: null,
        pilot: false,
        scores: { some: { judgeModelEntryId: { not: null } } },
      },
      select: {
        id: true,
        configVersionId: true,
        leftOut: true,
        scores: {
          where: { judgeModelEntryId: { not: null } },
          orderBy: { number: 'desc' },
          select: { taskVersionId: true, grade: true },
        },
        attempts: { take: 1, orderBy: { number: 'desc' }, select: { output: true } },
      },
    });
    const result = [];
    for (const row of rows) {
      const output = row.attempts[0]?.output;
      if (!output || filesOmitted(row.leftOut)) continue;
      const candidate = row.scores.flatMap(({ grade, taskVersionId }) =>
        isGradeResult(grade)
          ? (grade.assessments?.flatMap((a) =>
              a.grade?.rubric_result
                ? [
                    {
                      taskVersionId,
                      step: a.step,
                      judge: a.grade.rubric_result,
                      stoppedAt: grade.stopped_at,
                    },
                  ]
                : [],
            ) ?? [])
          : [],
      )[0];
      if (!candidate) continue;
      const { judge, step, taskVersionId, stoppedAt } = candidate;
      const steps = parseTrialOutput(output).steps ?? [];
      const position = step ?? stoppedAt ?? steps.length;
      const evidence = steps[position - 1];
      if (!evidence) continue;
      const version = await this.db.taskVersion.findUniqueOrThrow({
        where: { id: taskVersionId },
      });
      const task = readContent(version);
      const rule = step === null ? task : task.steps[position - 1];
      const judged = judgeEvidence(task, steps.slice(0, position), step);
      if (!rule || !judged) continue;
      const sources = step === null ? judged.trajectory : [judged];
      if (!sources.some(({ reply, files }) => reply.trim() || files.some((f) => f.content.trim())))
        continue;
      const content = {
        ...task,
        answer: rule.answer,
        reasoning: rule.reasoning,
        criteria: rule.criteria,
        startingFiles: step === null ? task.startingFiles : evidence.starting_files,
        steps: task.steps.slice(0, position),
        sessions: judged.trajectory.map(({ prompt }) => ({ prompt })),
        passMark: judge.pass_mark,
      };
      result.push({
        trialId: row.id,
        evidence: {
          ...judged,
          content,
          judge,
          configVersionId: row.configVersionId,
        },
      });
    }
    return result;
  }
  @Get('candidates')
  @Needs('model.assign')
  async candidates(): Promise<ReplyCandidate[]> {
    return (await this.available()).map(
      ({
        trialId,
        evidence: {
          scope,
          trajectory,
          reply,
          files,
          content: { sessions, criteria },
        },
      }) => ({ trialId, scope, trajectory, reply, files, sessions, criteria, hidden: true }),
    );
  }
  @Get('replies')
  @Needs('model.assign')
  async list(@CurrentCaller() caller: Caller) {
    return (
      await this.db.addedReply.findMany({
        where: { accountId: caller.id },
        orderBy: { number: 'asc' },
      })
    ).map(answer);
  }
  @Post('replies')
  @Needs('model.assign')
  async add(
    @Body({ schema: addReply }) input: z.infer<typeof addReply>,
    @CurrentCaller() caller: Caller,
  ) {
    const row = (await this.available(input.trialId))[0];
    if (!row) throw new NotFoundException();
    const saved = await this.db.addedReply.createManyAndReturn({
      data: [{ ...input, accountId: caller.id, evidence: toJson(row.evidence) }],
      skipDuplicates: true,
    });
    if (!saved[0]) throw new ConflictException();
    return answer(saved[0]);
  }
  @Put('replies/:id/marks')
  @Needs('model.assign')
  save(
    @Param('id', { schema: z.guid() }) id: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: humanMarks }) marks: z.infer<typeof humanMarks>,
  ) {
    return this.change(id, caller.id, marks);
  }
  @Post('replies/:id/finish')
  @Needs('model.assign')
  finish(@Param('id', { schema: z.guid() }) id: string, @CurrentCaller() caller: Caller) {
    return this.change(id, caller.id);
  }
  private change(id: string, accountId: string, input?: z.infer<typeof humanMarks>) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "AddedReply" WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.addedReply.findFirst({ where: { id, accountId } });
      if (!row) throw new NotFoundException();
      if (row.state !== 'marking') throw new ConflictException('The labels are final.');
      const { criteria, marks } = answer(row);
      const ids = new Set(criteria.map((c) => c.id));
      if (input?.some((m) => !ids.has(m.id)))
        throw new BadRequestException('Choose a criterion from this reply.');
      const merged = new Map([...marks, ...(input ?? [])].map((m) => [m.id, m]));
      if (!input && merged.size !== ids.size)
        throw new ConflictException('Mark every criterion first.');
      return answer(
        await tx.addedReply.update({
          where: { id },
          data: { marks: [...merged.values()], state: input ? 'marking' : 'labelled' },
        }),
      );
    });
  }
}
