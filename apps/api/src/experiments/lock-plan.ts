import { availableTask } from '../tasks/versions.js';
import { recordActivity } from '../platform/activity.js';
import { admitSpend, checkCap } from './project-budget.js';
import { ConflictException } from '@nestjs/common';
import { planReviews } from '../reviews/labels.js';
import { planJudge } from '../judge/plan-judge.js';
import { requireJudge } from '../judge/judge-choice.js';
import { taskTerms } from '../tasks/task-limits.js';
import { trialVersions } from '../configs/resolve-config.js';
import { configSettingsSchema } from '../configs/config.schema.js';
import { trialProfiles } from '../configs/lock-profiles.js';
import { toJson } from '../database/to-json.js';
import type { Prisma } from '../generated/prisma/client.js';
import { trialTermsSchema } from '../trials/trial.schema.js';
import type { Estimate } from './estimate.js';
import type { Plan } from './plan.js';
import { orderTrials } from './run-order.js';
import { designOf, isWithinLimits } from './statistical-calibration.js';

interface Lock {
  projectId: string;
  experimentId: string;
  /** A plan that is ready. */
  plan: Plan;
  estimate: Estimate;
  seed: number;
  startedById: string;
  repeatedFromId?: string;
  copies?: Map<string, string>;
  tokenLimit?: number | null;
}

/**
 * Writes what a plan names as rows: a run for each config version and every trial with its place in
 * the run order, and the design to calibrate. With that the experiment is Running, and the orchestrator finds its trials there.
 * The transaction must hold the experiment's row, and see it as a draft.
 */
export async function lockPlan(
  transaction: Prisma.TransactionClient,
  {
    projectId,
    experimentId,
    plan,
    estimate,
    seed,
    startedById,
    tokenLimit,
    repeatedFromId,
    copies,
  }: Lock,
): Promise<void> {
  const { baselineId, compared, tasks } = plan;
  const { required, judge, limitations, oracleConflict } = await planJudge(transaction, plan);
  if (oracleConflict) throw new ConflictException(oracleConflict);
  const review = await planReviews(transaction, projectId, tasks);
  if (review.blocked) throw new ConflictException(review.message);
  if (review.warn) limitations.push(review.message);
  if (required) plan.analysis.judgeModelEntryId = requireJudge(judge).modelEntryId;
  await transaction.scoreVersion.create({
    data: {
      experimentId,
      number: 1,
      state: 'completed',
      official: true,
      changes: [],
      excluded: [],
      reason: 'Original scoring',
      oracle: plan.oracle === true,
      judgeModelEntryId: judge?.modelEntryId ?? null,
      realModel: judge?.realModel ?? null,
      limitations,
    },
  });
  // Starts in the same project take turns, so no two runs get the same number.
  await transaction.$executeRaw`
    SELECT 1 FROM "Project" WHERE "id" = ${projectId}::uuid FOR NO KEY UPDATE`;
  await admitSpend(transaction, projectId);
  await checkCap(transaction, projectId, plan.execution.spendingCap);
  if (
    !(await transaction.experiment.findFirst({
      where: { id: experimentId, archivedAt: null, project: { archivedAt: null, demo: false } },
    }))
  )
    throw new ConflictException('Restore this experiment and its project before starting.');
  const { _max: last } = await transaction.run.aggregate({
    where: { projectId },
    _max: { number: true },
  });
  const configVersionIds = [
    baselineId ?? [],
    compared.map(({ configVersionId }) => configVersionId),
  ].flat();
  const snapshots = new Map<string, Awaited<ReturnType<typeof trialVersions>>>();
  for (const id of configVersionIds) snapshots.set(id, await trialVersions(transaction, id));
  const runs = await transaction.run.createManyAndReturn({
    data: configVersionIds.map((configVersionId, before) => ({
      projectId,
      experimentId,
      configVersionId,
      number: (last.number ?? 0) + before + 1,
    })),
  });
  const runOf = new Map(runs.map(({ id, configVersionId }) => [configVersionId, id]));

  const versions = await transaction.taskVersion.findMany({
    where: {
      id: { in: tasks.map((t) => t.taskVersionId) },
      task: availableTask(projectId),
    },
    select: { id: true, limits: true },
  });
  if (versions.length !== tasks.length)
    throw new ConflictException(
      'Restore or enable the selected tasks and task set before starting.',
    );
  const byVersion = new Map(versions.map((v) => [v.id, v.limits]));
  const profileFor = repeatedFromId
    ? null
    : await trialProfiles(
        transaction,
        projectId,
        configVersionIds,
        tasks.map((task) => task.taskVersionId),
      );
  // Every trial of a given config and task was locked with the same versions.
  const pinned = repeatedFromId
    ? await transaction.trial.findMany({
        where: { projectId, run: { experimentId: repeatedFromId }, index: 1 },
        select: {
          configVersionId: true,
          taskVersionId: true,
          profileVersionId: true,
          modelEntryVersionId: true,
          adapterEntryId: true,
          pairEntryId: true,
        },
      })
    : [];
  const original = new Map(
    pinned.map((row) => {
      const configVersionId = copies?.get(row.configVersionId) ?? row.configVersionId;
      return [configVersionId + ' ' + row.taskVersionId, { ...row, configVersionId }];
    }),
  );
  const configs = await transaction.configVersion.findMany({
    where: { id: { in: configVersionIds } },
    select: { id: true, settings: true },
  });
  const termsOf = new Map(
    configs.map(({ id, settings }) => {
      const { stepBudget, tokenBudget } = configSettingsSchema.parse(settings);
      return [
        id,
        trialTermsSchema.parse({
          ...plan.execution,
          stepBudget,
          tokenBudget: Math.min(tokenBudget, tokenLimit ?? tokenBudget),
        }),
      ];
    }),
  );
  const trials = orderTrials(plan, seed).flatMap(({ config, task, index }, before) => {
    const configVersionId = configVersionIds[config];
    const runId = runOf.get(configVersionId ?? '');
    const taskVersionId = tasks[task]?.taskVersionId;
    const terms = termsOf.get(configVersionId ?? '');
    if (!configVersionId || !runId || !taskVersionId || !terms) {
      throw new Error('The run order names a config or a task that the plan does not have');
    }
    const place = before + 1;
    const previous = original.get(configVersionId + ' ' + taskVersionId);
    if (!profileFor && !previous)
      throw new ConflictException('The original trial versions are missing.');
    const versions = previous ?? {
      configVersionId,
      taskVersionId,
      ...snapshots.get(configVersionId),
      profileVersionId: profileFor?.(configVersionId, taskVersionId) ?? null,
    };
    return [
      {
        projectId,
        runId,
        place,
        ...versions,
        index,
        terms: taskTerms(terms, byVersion.get(taskVersionId)),
        createdById: startedById,
      },
    ];
  });
  await transaction.trial.createMany({ data: trials });
  const request = designOf(plan, seed);
  const at = new Date();
  await transaction.runEvent.create({
    data: { experimentId, type: 'started', at, byId: startedById },
  });
  const started = await transaction.experiment.update({
    where: { id: experimentId },
    data: {
      state: 'running',
      taskReviews: review.reviews.map(toJson),
      plan: toJson(plan),
      estimate,
      lockedAt: at,
      plannedComparisons: request.comparisons,
      seed,
      concurrentTrials: plan.execution.concurrentTrials,
      ...(plan.execution.spendingCap && { spendingCap: plan.execution.spendingCap }),
    },
  });
  await recordActivity(transaction, {
    accountId: startedById,
    action: 'experiment_started',
    projectId,
    targetKind: 'experiment',
    targetId: experimentId,
    targetName: started.name,
  });
  // Its design is known now. The orchestrator has it worked out, beside the run.
  await transaction.statisticalCalibration.create({
    data: {
      experimentId,
      state: isWithinLimits(request) ? 'waiting' : 'too_large',
      request: toJson(request),
    },
  });
}
