import { ConflictException } from '@nestjs/common';
import { createHarnessConfig, createModelConfig } from '../configs/components.js';
import { harnessSettingsSchema, modelSettingsSchema } from '../configs/config.schema.js';
import { profileSelection, recordedProfile } from '../profiles/versions.js';
import type { TrialResult } from '../trials/trial.schema.js';
import { readAttemptUsage, type AttemptUsage } from './comparison-request.js';
import {
  countsAs,
  effectiveResult,
  resultFields,
  evaluatedSettings,
} from '../trials/effective-result.js';
import { labels } from '../reviews/labels.js';
import { officialScore, scoringTasks } from '../judge/score-versions.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from './plan.js';
import type { TaskResults, SaveEvaluated, SavedConfigs } from './results.schema.js';

/** A completed experiment's tasks and their trials. The trace stays on the trial's own route. */
export async function readTaskResults(
  database: Prisma.TransactionClient,
  experimentId: string,
  plan: Plan,
): Promise<TaskResults> {
  const scoring = await officialScore(database, experimentId);
  const selected =
    scoring && scoring.number > 1 ? await scoringTasks(database, plan, scoring) : null;
  const trials = await database.trial.findMany({
    where: { run: { experimentId } },
    select: {
      id: true,
      index: true,
      place: true,
      configVersionId: true,
      configVersion: {
        select: {
          number: true,
          modelConfigVersionId: true,
          harnessConfigVersionId: true,
          config: { select: { name: true } },
        },
      },
      profileVersion: profileSelection,
      taskVersionId: true,
      taskVersion: { select: { task: { select: { name: true } } } },
      ...resultFields(scoring?.number ?? 1),
      attempts: {
        select: { id: true, number: true, ending: true, reason: true },
        orderBy: { number: 'asc' },
      },
    },
    orderBy: { place: 'asc' },
  });
  const { taskReviews } = await database.experiment.findUniqueOrThrow({
    where: { id: experimentId },
    select: { taskReviews: true },
  });
  const reviews = await labels(
    database,
    plan.tasks.map((t) => t.taskVersionId),
    taskReviews,
  );
  const usage = await readAttemptUsage(
    database,
    experimentId,
    trials.flatMap((trial) => trial.attempts.slice(-1).map((a) => a.id)),
  );
  const order = [plan.baselineId, ...plan.compared.map((c) => c.configVersionId)];
  const byTask = Map.groupBy(trials, (trial) => trial.taskVersionId);
  return plan.tasks
    .filter((t) => !selected || selected.has(t.taskVersionId))
    .map(({ taskVersionId }) => {
      const ofTask = byTask.get(taskVersionId);
      const first = ofTask?.[0];
      if (!ofTask || !first) throw new Error('A completed task has no trials');
      const byConfig = Map.groupBy(ofTask, (trial) => trial.configVersionId);
      const configs = order.map((configVersionId) => {
        const rows = configVersionId && byConfig.get(configVersionId);
        if (!configVersionId || !rows || !rows[0]) throw new Error('Missing config trials');
        // A historical config can have a different profile on every task.
        const { configVersion, profileVersion } = rows[0];
        const trials = rows.map(({ id, index, place, attempts, scores, diagnoses }) => {
          const last = attempts.at(-1);
          const result = effectiveResult(last?.ending, scores[0], diagnoses[0]);
          if (!last || !result || place === null)
            throw new Error('An experiment trial has no result or place');
          return {
            id,
            index,
            place,
            result,
            ...usage(last.id),
            attempts: attempts.map(({ number, ending, reason }) => ({ number, ending, reason })),
          };
        });
        const countedAsFailures = figures(trials, false);
        return {
          configVersionId,
          config: {
            versionId: configVersionId,
            name: configVersion.config.name,
            number: configVersion.number,
            ...(configVersion.modelConfigVersionId &&
              configVersion.harnessConfigVersionId && {
                modelConfigVersionId: configVersion.modelConfigVersionId,
                harnessConfigVersionId: configVersion.harnessConfigVersionId,
              }),
          },
          profile: recordedProfile(profileVersion),
          countedAsFailures,
          leftOut: figures(trials, true),
          notScored: countedAsFailures.notScored,
          awaitingDiagnosis: trials.filter(({ result }) => result === 'failed_awaiting_diagnosis')
            .length,
          trials: trials.map(({ id, index, place, result, attempts }) => ({
            id,
            index,
            place,
            result,
            attempts,
          })),
        };
      });
      const review = reviews.find((r) => r.taskVersionId === taskVersionId)?.review;
      if (!review) throw new Error('Missing task review');
      return { taskVersionId, review, name: first.taskVersion.task.name, configs };
    });
}

/** Totals from scored final attempts only. A missing price or token count stays unknown. */
function figures(trials: Array<{ result: TrialResult } & AttemptUsage>, leaveOut: boolean) {
  const scored = trials.filter(({ result }) => countsAs(result, leaveOut) !== 'not-scored');
  const total = (key: 'tokens' | 'cost_usd' | 'duration_ms') =>
    scored.length
      ? scored.reduce<number | null>((sum, trial) => {
          const value = trial[key];
          return sum === null || value === null ? null : sum + value;
        }, 0)
      : null;
  return {
    passed: scored.filter((t) => t.result === 'passed').length,
    scored: scored.length,
    notScored: trials.length - scored.length,
    durationMs: total('duration_ms'),
    tokens: total('tokens'),
    costUsd: total('cost_usd'),
  };
}

/** Equivalent cells point to the same run. Copy only its immutable inputs, never client settings. */
export async function saveEvaluatedConfigs(
  tx: Prisma.TransactionClient,
  projectId: string,
  experimentId: string,
  actorId: string,
  { configVersionId, modelName, harnessName, reason }: SaveEvaluated,
  contentHash: string,
) {
  const evaluated = await evaluatedSettings(tx, projectId, [contentHash], {
    experimentId,
    configVersionId,
  });
  const snapshot = evaluated.has(contentHash)
    ? await tx.configVersion.findUnique({
        where: { id: configVersionId, contentHash, config: { projectId } },
      })
    : null;
  if (!snapshot?.modelEntryVersionId || !snapshot.harnessConfigVersionId)
    throw new ConflictException('This run has no scored evidence for these settings.');
  const saved: SavedConfigs = {};
  if (modelName)
    saved.model = await createModelConfig(tx, projectId, actorId, {
      name: modelName,
      reason,
      modelEntryVersionId: snapshot.modelEntryVersionId,
      settings: modelSettingsSchema.strip().parse(snapshot.settings),
    });
  if (harnessName)
    saved.harness = await createHarnessConfig(tx, projectId, actorId, {
      name: harnessName,
      reason,
      harnessBuildId: snapshot.harnessBuildId,
      settings: harnessSettingsSchema.parse(snapshot.harnessSettings),
    });
  return saved;
}
