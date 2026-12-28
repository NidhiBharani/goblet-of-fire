import type { Prisma } from '../generated/prisma/client.js';
import { materializeConfig, resolveConfig } from '../configs/resolve-config.js';
import { admitSpend } from '../experiments/project-budget.js';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import type { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { isId } from '../is-id.js';
import { emptyPlan, planSchema } from '../experiments/plan.js';
import { estimatePlan } from '../experiments/estimate.js';
import { judgeChoice, judgingCost, requireJudge } from '../judge/judge-choice.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { differencesBetween } from '../configs/config-difference.js';
import { contentHash } from '../content-hash.js';
import { trialTermsSchema } from './trial.schema.js';
import { failedTrial } from './failures.controller.js';
import {
  selectionSchema,
  startCrossCheckSchema,
  type CrossCheck,
  type CrossCheckEstimate,
  type Selection,
} from './cross-check.schema.js';
import { Trials } from './trials.js';
import { TrialQueue } from './trial-queue.js';
import { TrialStates } from './trial-states.js';

@Controller('projects/:projectId/trials/:trialId/cross-checks')
export class CrossCheckController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Trials) private readonly trials: Trials,
    @Inject(TrialQueue) private readonly queue: TrialQueue,
    @Inject(TrialStates) private readonly states: TrialStates,
  ) {}
  private async preview(
    tx: Prisma.TransactionClient,
    projectId: string,
    trialId: string,
    { pairs, trialsPerConfig }: Selection,
  ) {
    const { trial, experiment } = await failedTrial(tx, projectId, trialId);
    const original = await tx.configVersion.findUniqueOrThrow({
      where: { id: trial.configVersionId, config: { projectId } },
      select: { contentHash: true },
    });
    const seen = new Set([original.contentHash]);
    const versions = [];
    for (const pair of pairs) {
      const v = await resolveConfig(tx, projectId, pair);
      if (seen.has(v.contentHash))
        throw new ConflictException(
          'Choose distinct settings that differ from the original trial.',
        );
      seen.add(v.contentHash);
      versions.push({ ...v, versionId: v.contentHash });
    }
    const plan = experiment ? planSchema.parse(experiment.plan) : structuredClone(emptyPlan);
    const models = await tx.modelEntryVersion.findMany({
      where: { id: { in: versions.map((v) => v.modelEntryVersionId) } },
    });
    for (const v of models) {
      const id = v.modelEntryId;
      if (!plan.prices[id] && v.inputPricePerMillion && v.outputPricePerMillion)
        plan.prices[id] = {
          inputUsdPerMillion: v.inputPricePerMillion.toNumber(),
          outputUsdPerMillion: v.outputPricePerMillion.toNumber(),
        };
    }
    const estimate = estimatePlan(
      {
        ...plan,
        baselineId: versions[0]?.versionId ?? null,
        compared: versions.slice(1).map((v) => ({ configVersionId: v.versionId, label: v.name })),
        tasks: [{ taskVersionId: trial.taskVersionId, main: true }],
        trialsPerTask: { main: trialsPerConfig, other: 1 },
      },
      versions,
    );
    const rubric =
      Array.isArray(trial.taskVersion.criteria) && trial.taskVersion.criteria.length > 0;
    const judge = judgingCost(
      rubric ? requireJudge(await judgeChoice(tx)) : null,
      rubric ? versions.length * trialsPerConfig : 0,
    );
    const costUsd =
      estimate.costUsd === null || judge.costUsd === null ? null : estimate.costUsd + judge.costUsd;
    const formula =
      estimate.configs.map((c) => c.formula).join(' + ') +
      (rubric ? ' + judge ' + String(judge.costUsd ?? 'unknown') : '');
    const answer: CrossCheckEstimate = {
      ...estimate,
      formula,
      costUsd,
      judgeCostUsd: judge.costUsd,
    };
    return { trial, versions, answer, selection: contentHash({ pairs, trialsPerConfig, answer }) };
  }

  @Post('estimate')
  @Needs('experiment.run', projectInAddress)
  async estimate(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Body({ schema: selectionSchema }) input: Selection,
    @CurrentCaller() caller: Caller,
  ) {
    const { selection, answer } = await this.db.$transaction((tx) =>
      this.preview(tx, projectId, trialId, input),
    );
    const key = { trialId, byId: caller.id };
    await this.db.crossCheckEstimate.upsert({
      where: { trialId_byId: key },
      create: { ...key, selection },
      update: { selection },
    });
    return answer;
  }

  @Post()
  @Needs('experiment.run', projectInAddress)
  async start(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Body({ schema: startCrossCheckSchema }) input: z.infer<typeof startCrossCheckSchema>,
    @CurrentCaller() caller: Caller,
  ) {
    const { id, ids } = await this.db.$transaction(
      async (tx) => {
        await admitSpend(tx, projectId);
        const { trial, selection, versions } = await this.preview(tx, projectId, trialId, input);
        const consumed = await tx.crossCheckEstimate.deleteMany({
          where: { trialId, byId: caller.id, selection },
        });
        if (!consumed.count)
          throw new ConflictException('Review the estimate for this selection first.');
        const { id } = await tx.crossCheck.create({
          data: { trialId, startedById: caller.id, hypothesis: input.hypothesis },
        });
        const ids: string[] = [];
        const terms = trialTermsSchema.nullable().parse(trial.terms);
        for (const version of versions) {
          const { id: configVersionId } = await materializeConfig(
            tx,
            projectId,
            caller.id,
            version,
          );
          const { stepBudget, tokenBudget } = version.harnessSettings;
          for (let i = 0; i < input.trialsPerConfig; i++) {
            const planned = await this.trials.planOutsideRun(
              tx,
              projectId,
              { configVersionId, taskVersionId: trial.taskVersionId },
              caller.id,
              terms && { ...terms, stepBudget, tokenBudget },
              id,
            );
            ids.push(planned.id);
          }
        }
        return { id, ids };
      },
      { timeout: 60000 },
    );
    for (const member of ids) {
      await this.queue.add(member);
      await this.states.move(member, 'planned', 'queued');
    }
    return { id };
  }

  @Get(':crossCheckId')
  @Needs('experiment.view', projectInAddress)
  async grid(
    @Param('projectId') projectId: string,
    @Param('trialId') trialId: string,
    @Param('crossCheckId') id: string,
  ): Promise<CrossCheck> {
    if (!isId(id) || !isId(trialId)) throw new NotFoundException();
    const check = await this.db.crossCheck.findUnique({
      where: { id, trialId, original: { projectId } },
      include: { original: true, trials: { orderBy: { index: 'asc' } } },
    });
    if (!check) throw new NotFoundException();
    const startedBy = await this.db.account.findUniqueOrThrow({
      where: { id: check.startedById },
      select: { id: true, name: true },
    });
    const configs = await readConfigVersions(this.db, {
      config: { projectId },
      id: { in: [check.original, ...check.trials].map((t) => t.configVersionId) },
    });
    const config = configs.find((c) => c.versionId === check.original.configVersionId);
    if (!config) throw new NotFoundException();
    const source = await this.trials.read(projectId, trialId);
    const original = {
      config,
      trialId,
      state: source.state,
      result: source.result,
      profile: source.profile,
    };
    let spend: number | null = 0;
    const rows: CrossCheck['rows'] = [];
    for (const other of configs) {
      if (other.versionId === config.versionId) continue;
      const trials = [];
      for (const t of check.trials.filter((t) => t.configVersionId === other.versionId)) {
        const { result, state, totals, judgeCostUsd, profile } = await this.trials.read(
          projectId,
          t.id,
        );
        trials.push({ trialId: t.id, result, state, profile });
        if (totals.costUsd === null || judgeCostUsd === null) spend = null;
        else if (spend !== null) spend += totals.costUsd + (judgeCostUsd ?? 0);
      }
      rows.push({ config: other, differsIn: differencesBetween(config, other), trials });
    }
    const all = rows.flatMap((r) => r.trials);
    const hint = all.every((t) => t.result?.startsWith('failed_'))
      ? 'Failed on every config'
      : rows
          .map(
            (r) =>
              r.config.name +
              ': ' +
              r.trials
                .map((t) =>
                  t.result === 'passed'
                    ? 'passed'
                    : t.result?.startsWith('failed_')
                      ? 'failed'
                      : t.result
                        ? 'not scored'
                        : t.state,
                )
                .join(', '),
          )
          .join('. ');
    return {
      id,
      task: source.task,
      hypothesis: check.hypothesis,
      startedBy,
      original,
      spendUsd: spend,
      rows,
      hint,
    };
  }
}
