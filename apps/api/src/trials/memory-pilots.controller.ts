import { configPairSchema as choice } from '../configs/config.schema.js';
import { resolveConfig } from '../configs/resolve-config.js';
import {
  Body,
  ConflictException,
  Controller,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { contentHash } from '../content-hash.js';
import { Database } from '../database/database.js';
import { rubrics } from '../judge/assessments.js';
import { judgeChoice, judgingCost, requireJudge } from '../judge/judge-choice.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { readContent } from '../tasks/versions.js';
import { Trials } from './trials.js';

const confirmation = choice.extend({ estimateId: z.string().min(1) });
const address = z.object({ projectId: z.guid(), versionId: z.guid() });
type Address = z.infer<typeof address>;
const count = 3;

export type MemoryPilotEstimate = {
  estimateId: string;
  count: number;
  memoryMode: 'off';
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
};
export type MemoryPilots = { trialIds: string[] };

@Controller('projects/:projectId/task-versions/:versionId/validation/memory-required')
export class MemoryPilotsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Trials) private readonly trials: Trials,
  ) {}
  @Post('estimate')
  @Needs('task.edit', projectInAddress)
  async estimate(
    @Param({ schema: address }) p: Address,
    @Body({ schema: choice }) pair: z.infer<typeof choice>,
  ): Promise<MemoryPilotEstimate> {
    const { projectId, versionId } = p;
    const version = await this.db.taskVersion.findFirst({
      where: { id: versionId, task: { projectId } },
    });
    if (!version) throw new NotFoundException();
    const config = await this.db.$transaction((tx) =>
      resolveConfig(tx, projectId, {
        ...pair,
        overrides: { memoryMode: 'off', seedMemoryVersionId: null },
      }),
    );
    const content = readContent(version);
    const rubricCount = rubrics(content).length;
    if (!content.steps.some((s) => s.session > 1))
      throw new ConflictException('A memory check needs several sessions.');
    const judge = rubricCount ? requireJudge(await judgeChoice(this.db)) : null;
    const grading = judgingCost(judge, count * rubricCount);
    // One call per instruction, with the same token assumptions as a judge estimate.
    const calls = count * content.steps.length;
    const model = await this.db.modelEntryVersion.findUniqueOrThrow({
      where: { id: config.modelEntryVersionId },
    });
    const inputTokens = calls * 1000,
      outputTokens = calls * 500;
    const costUsd =
      model.inputPricePerMillion == null ||
      model.outputPricePerMillion === null ||
      grading.costUsd === null
        ? null
        : (inputTokens * model.inputPricePerMillion.toNumber() +
            outputTokens * model.outputPricePerMillion.toNumber()) /
            1_000_000 +
          grading.costUsd;
    const estimate = {
      count,
      calls: calls + grading.calls,
      inputTokens: inputTokens + grading.inputTokens,
      outputTokens: outputTokens + grading.outputTokens,
      costUsd,
    };
    return {
      ...estimate,
      memoryMode: 'off',
      estimateId: contentHash({
        projectId,
        versionId,
        pair,
        model: model.id,
        grading,
        estimate,
      }),
    };
  }
  @Post()
  @Needs('task.edit', projectInAddress)
  async run(
    @Param({ schema: address }) p: Address,
    @Body({ schema: confirmation }) { estimateId, ...pair }: z.infer<typeof confirmation>,
    @CurrentCaller() caller: Caller,
  ): Promise<MemoryPilots> {
    const estimate = await this.estimate(p, pair);
    if (estimate.estimateId !== estimateId)
      throw new ConflictException('Review the current pilot cost first.');
    const trialIds: string[] = [];
    for (let i = 0; i < count; i++) {
      const trial = await this.trials.start(
        p.projectId,
        { ...pair, taskVersionId: p.versionId, memoryPilot: true },
        caller.id,
        true,
      );
      trialIds.push(trial.id);
    }
    return { trialIds };
  }
}
