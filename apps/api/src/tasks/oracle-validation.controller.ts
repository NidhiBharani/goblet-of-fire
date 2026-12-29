import type { JudgeMarksRequest, RubricResult } from '@goblet/contracts';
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
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { verifyOracle } from '../judge/oracle-marks.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { validationId, validationInput } from './oracle-validation.js';
import { references } from './reference.js';
import { validationSchema, type VersionContent } from './task.schema.js';
import { availableTask, lockTask, readContent } from './versions.js';

const address = z.object({ projectId: z.guid(), versionId: z.guid() });
type Address = z.infer<typeof address>;

// Only saved replies and changed text are quotable. Previous prompts are context.
function* targets(task: VersionContent) {
  for (const { step, content } of references(task)) {
    const { criteria, answer, passMark, sessions, startingFiles, reasoning } = content;
    if (!criteria.length) continue;
    const common = { step: step ?? null, criteria, passMark, sessions, startingFiles, reasoning };
    yield {
      ...common,
      id: validationId(step, 'reference'),
      reply: answer.finalAnswer ?? '',
      files: answer.files,
    };
    for (const [kind, examples] of [
      ['good', answer.goodReplies],
      ['bad', answer.badReplies],
    ] as const)
      for (const [index, reply] of examples.entries())
        yield { ...common, id: validationId(step, kind, index), reply, files: [] };
  }
}

@Controller('projects/:projectId/task-versions/:versionId/oracle-validation')
export class OracleValidationController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  private async version({ projectId, versionId }: Address) {
    const version = await this.db.taskVersion.findFirst({
      where: { id: versionId, task: availableTask(projectId) },
      include: { validation: true },
    });
    if (!version) throw new NotFoundException('Task version not found.');
    return version;
  }

  @Get()
  @Needs(['task.edit', 'answer.view'], projectInAddress)
  async read(@Param({ schema: address }) p: Address) {
    const version = await this.version(p);
    const validation = version.validation ? validationSchema.parse(version.validation) : null;
    return {
      versionId: version.id,
      state: validation?.state ?? null,
      checks: validation?.checks ?? [],
      assessments: [...targets(readContent(version))],
    };
  }

  @Post()
  @Needs(['task.edit', 'answer.view'], projectInAddress)
  async submit(
    @Param({ schema: address }) p: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: validationInput }) input: z.infer<typeof validationInput>,
  ) {
    const version = await this.version(p);
    const expected = [...targets(readContent(version))];
    const supplied = new Map(input.assessments.map((a) => [a.id, a.marks]));
    if (
      supplied.size !== input.assessments.length ||
      supplied.size !== expected.length ||
      expected.some((target) => !supplied.has(target.id))
    )
      throw new BadRequestException(
        'Give one set of marks for every saved reference and example ID.',
      );
    const rubrics: Record<string, RubricResult> = {};
    for (const { step, id, reply, files, criteria, passMark } of expected) {
      const evidence: Omit<JudgeMarksRequest, 'marks'> = {
        scope: step === null ? 'task' : 'step',
        trajectory: [],
        reply,
        files,
        criteria,
        pass_mark: passMark,
      };
      rubrics[id] = await verifyOracle(this.settings.gradingUrl, evidence, supplied.get(id) ?? []);
      const empty = validationId(step ?? undefined, 'empty');
      if (!rubrics[empty])
        rubrics[empty] = await verifyOracle(
          this.settings.gradingUrl,
          { ...evidence, reply: '', files: [] },
          [],
        );
    }
    const oracle = toJson({
      submittedById: caller.id,
      submittedAt: new Date().toISOString(),
      rubrics,
    });
    const versionId = version.id;
    return this.db.$transaction(async (tx) => {
      await lockTask(tx, version.taskId);
      const current = await tx.taskValidation.findUnique({
        where: { versionId },
        select: { state: true },
      });
      if (current && ['waiting', 'running'].includes(current.state))
        throw new ConflictException('Validation is already in progress.');
      return tx.taskValidation.upsert({
        where: { versionId },
        create: { versionId, oracle },
        update: { state: 'waiting', checks: [], oracle },
        select: { versionId: true, state: true },
      });
    });
  }
}
