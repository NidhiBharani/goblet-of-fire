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
import { judgeChoice, judgingCost, requireJudge } from '../judge/judge-choice.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { readContent } from '../tasks/versions.js';
import { Trials } from './trials.js';

const choice = z.strictObject({ configVersionId: z.guid() });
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
    @Body({ schema: choice }) { configVersionId }: z.infer<typeof choice>,
  ): Promise<MemoryPilotEstimate> {
    const { projectId, versionId } = p;
    const version = await this.db.taskVersion.findFirst({
      where: { id: versionId, task: { projectId } },
    });
    const config = await this.db.configVersion.findFirst({
      where: { id: configVersionId, config: { projectId } },
      include: { modelEntry: { include: { currentVersion: true } } },
    });
    if (!version || !config) throw new NotFoundException();
    const { sessions, criteria } = readContent(version);
    if (sessions.length < 2) throw new ConflictException('A memory check needs several sessions.');
    const judge = criteria.length ? requireJudge(await judgeChoice(this.db)) : null;
    const grading = judgingCost(judge, judge ? count : 0);
    // One call per session, with the same token assumptions as a judge estimate.
    const calls = count * sessions.length;
    const model = config.modelEntry.currentVersion;
    const inputTokens = calls * 1000,
      outputTokens = calls * 500;
    const costUsd =
      model?.inputPricePerMillion == null ||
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
        configVersionId,
        model: model?.id,
        grading,
        estimate,
      }),
    };
  }
  @Post()
  @Needs('task.edit', projectInAddress)
  async run(
    @Param({ schema: address }) p: Address,
    @Body({ schema: confirmation }) { configVersionId, estimateId }: z.infer<typeof confirmation>,
    @CurrentCaller() caller: Caller,
  ): Promise<MemoryPilots> {
    const estimate = await this.estimate(p, { configVersionId });
    if (estimate.estimateId !== estimateId)
      throw new ConflictException('Review the current pilot cost first.');
    const trialIds: string[] = [];
    for (let i = 0; i < count; i++) {
      const trial = await this.trials.start(
        p.projectId,
        { configVersionId, taskVersionId: p.versionId, memoryPilot: true },
        caller.id,
        true,
      );
      trialIds.push(trial.id);
    }
    return { trialIds };
  }
}
