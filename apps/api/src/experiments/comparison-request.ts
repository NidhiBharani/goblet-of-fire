import { effectiveResult, resultFields } from '../trials/effective-result.js';
import type { TrialResult } from '../trials/trial.schema.js';
import { officialScore, scoringTasks } from '../judge/score-versions.js';
import type { ScoreVersion } from '../generated/prisma/client.js';
import { parseTraceEvent, type ComparedTrial, type ComparisonRequest } from '@goblet/contracts';
import { ExperimentState, type Prisma } from '../generated/prisma/client.js';
import { planSchema, plannedPairs } from './plan.js';
import { attemptFigures } from './spend.js';
import { agentGroup, taskGroups } from './task-groups.js';
import type { ExploratoryPair } from './results.schema.js';

const cancelled = (state: string) => state === 'cancelled';

/** Only these experiments have finished with their trials, including cancellation (#33). */
export const endedStates: ExperimentState[] = Object.values(ExperimentState).filter(
  (state) => state === 'completed' || cancelled(state),
);

/** So many attempts have their traces in memory at once. */
const BATCH = 200;

/**
 * What the grading service has to know to compare the configs of an experiment: its locked plan and
 * every trial that ended with a result. A cancelled trial has none.
 */
export async function readComparisonRequest(
  database: Prisma.TransactionClient,
  experimentId: string,
  pair?: ExploratoryPair,
  version?: ScoreVersion | null,
  recorded: boolean | Date = false,
): Promise<Omit<ComparisonRequest, 'awaiting_diagnosis'>> {
  const {
    plan: stored,
    seed,
    state,
  } = await database.experiment.findUniqueOrThrow({
    where: { id: experimentId },
  });
  const plan = planSchema.parse(stored);
  // An explicit null requests the original comparison even after a rescore.
  const scoring = version === undefined ? await officialScore(database, experimentId) : version;
  const selected =
    scoring && scoring.number > 1 ? await scoringTasks(database, plan, scoring) : null;
  if (selected) plan.tasks = plan.tasks.filter((t) => selected.has(t.taskVersionId));
  const { tasks, analysis } = plan;
  const baselineId = pair?.baselineId ?? plan.baselineId;
  const compared = pair ? [pair] : plan.compared;
  const comparisons: ReturnType<typeof plannedPairs> = pair
    ? [{ referenceId: pair.baselineId, configVersionId: pair.configVersionId }]
    : plannedPairs(plan);
  if (baselineId === null || seed === null) throw new Error('The plan is not locked');
  const { byTask } = await taskGroups(database, {
    ...plan,
    tasks: tasks.map((t) => ({
      ...t,
      taskVersionId: selected?.get(t.taskVersionId)?.id ?? t.taskVersionId,
    })),
  });
  const groupFor = (id: string) => byTask.get(selected?.get(id)?.id ?? id) ?? [];
  const shared = await database.configVersion.findMany({
    where: {
      runs: { some: { experimentId } },
      settings: { path: ['memoryMode'], equals: 'shared' },
    },
    select: { id: true },
  });
  const trials = await readTrials(database, experimentId, scoring?.number ?? 1, recorded, pair);
  const trialsOf = (configVersionId: string, taskVersionId: string) =>
    trials.get(keyOf({ configVersionId, taskVersionId })) ?? [];

  return {
    baseline: baselineId,
    exploratory: pair !== undefined,
    comparisons: comparisons.map(({ referenceId, configVersionId, verdictAgentIds = [] }) => ({
      reference: referenceId,
      config: configVersionId,
      planned_groups: verdictAgentIds
        .filter((id) =>
          tasks.some((t) =>
            groupFor(t.taskVersionId).some((g) => g.grouping === 'agent' && g.group === id),
          ),
        )
        .map(agentGroup),
    })),
    tasks: tasks.map(({ taskVersionId, main }) => ({
      task: taskVersionId,
      main,
      groups: groupFor(taskVersionId),
      baseline: trialsOf(baselineId, taskVersionId),
      configs: compared.map(({ configVersionId }) => ({
        config: configVersionId,
        trials: trialsOf(configVersionId, taskVersionId),
      })),
    })),
    // The plan has percentages and points, and the contract has fractions.
    level: analysis.confidenceLevel / 100,
    minimum_difference:
      analysis.minimumDifference === null ? null : analysis.minimumDifference / 100,
    maximum_unscored: analysis.maximumUnscored / 100,
    shared_memory: shared.map(({ id }) => id),
    cancelled: cancelled(state),
    seed,
  };
}

const keyOf = (of: { configVersionId: string; taskVersionId: string }) =>
  `${of.configVersionId} ${of.taskVersionId}`;

/** The trials of an experiment by their config and task. */
export async function readTrials(
  database: Prisma.TransactionClient,
  experimentId: string,
  number: number,
  recorded: boolean | Date,
  pair?: ExploratoryPair,
  {
    byId,
    effective,
    gradedFirstTry,
  }: {
    byId?: Map<string, ComparedTrial>;
    effective?: Map<string, TrialResult>;
    gradedFirstTry?: Set<string>;
  } = {},
): Promise<Map<string, ComparedTrial[]>> {
  const where = {
    run: { experimentId },
    ...(pair ? { configVersionId: { in: [pair.baselineId, pair.configVersionId] } } : {}),
  };
  const ofExperiment = { trial: where };
  const trials = await database.trial.findMany({
    where,
    select: {
      id: true,
      configVersionId: true,
      taskVersionId: true,
      state: true,
      ...resultFields(number, recorded),
    },
    orderBy: { place: 'asc' },
  });
  const attempts = await database.attempt.findMany({
    where: ofExperiment,
    select: { id: true, trialId: true, ending: true, number: true },
    orderBy: { number: 'asc' },
  });
  // The last attempt of a trial replaces the ones before it.
  const lastOf = new Map(attempts.map((attempt) => [attempt.trialId, attempt]));
  const usage = await readAttemptUsage(
    database,
    experimentId,
    [...lastOf.values()].map(({ id }) => id),
  );

  const byConfigAndTask = new Map<string, ComparedTrial[]>();
  for (const trial of trials) {
    if (cancelled(trial.state)) continue;
    const last = lastOf.get(trial.id);
    if (!last?.ending) throw new Error(`Trial ${trial.id} has no trial result`);
    // Use the original execution even if a later diagnosis changes the score.
    if (last.number === 1 && (last.ending === 'passed' || last.ending === 'failed_wrong_result'))
      gradedFirstTry?.add(trial.id);
    const key = keyOf(trial);
    const result = effectiveResult(last.ending, trial.scores[0], trial.diagnoses[0]) ?? last.ending;
    effective?.set(trial.id, result);
    const row = {
      result: countsAs(result),
      ...usage(last.id),
    };
    byId?.set(trial.id, row);
    byConfigAndTask.set(key, [...(byConfigAndTask.get(key) ?? []), row]);
  }
  return byConfigAndTask;
}

export function countsAs(result: TrialResult): ComparedTrial['result'] {
  switch (result) {
    case 'passed':
      return 'passed';
    case 'failed_awaiting_diagnosis':
      return 'awaiting_diagnosis';
    case 'not_scored_task_fault':
    case 'not_scored_platform_fault':
    case 'not_scored_provider_fault':
    case 'not_scored_container_fault':
    case 'not_scored_judge_fault':
    case 'not_scored_settings_mismatch':
      return 'not_scored';
    case 'failed_diagnosed':
    case 'failed_wrong_result':
    case 'failed_out_of_budget':
    case 'failed_harness_crash':
    case 'failed_broke_container':
    case 'failed_model_refused':
      return 'failed';
  }
}

export type AttemptUsage = Omit<ComparedTrial, 'result'>;

/** The same locked prices and model/tool time back the comparison and the per-task evidence. */
export async function readAttemptUsage(
  database: Prisma.TransactionClient,
  experimentId: string,
  attemptIds: string[],
) {
  const figures = await attemptFigures(database, experimentId);
  const modelMs = await readModelTime(database, { trial: { run: { experimentId } } });
  const toolMs = await readToolTime(database, attemptIds);
  return (id: string): AttemptUsage => {
    const { usd, tokens } = figures.get(id) ?? { usd: 0, tokens: 0 };
    return { cost_usd: usd, duration_ms: (modelMs.get(id) ?? 0) + (toolMs.get(id) ?? 0), tokens };
  };
}

/** How long the model calls of each attempt took, without their waits on a rate limit. */
async function readModelTime(
  database: Prisma.TransactionClient,
  attempt: Prisma.AttemptWhereInput,
): Promise<Map<string, number>> {
  const sums = await database.modelCall.groupBy({
    by: ['attemptId'],
    where: { attempt },
    _sum: { durationMs: true, rateLimitWaitMs: true },
  });
  return new Map(
    sums.map(({ attemptId, _sum }) => [
      attemptId,
      (_sum.durationMs ?? 0) - (_sum.rateLimitWaitMs ?? 0),
    ]),
  );
}

/** How long the tools of each attempt took. Where the harness does not say, it is by their events. */
async function readToolTime(
  database: Prisma.TransactionClient,
  attemptIds: string[],
): Promise<Map<string, number>> {
  const total = new Map<string, number>();
  for (let from = 0; from < attemptIds.length; from += BATCH) {
    const stored = await database.traceEvent.findMany({
      where: { attemptId: { in: attemptIds.slice(from, from + BATCH) } },
      orderBy: { position: 'asc' },
    });
    const calledAt = new Map<string, number>();
    for (const { attemptId, event: json } of stored) {
      const event = parseTraceEvent(json);
      if (event.type === 'tool_call') {
        calledAt.set(`${attemptId} ${event.call_id}`, Date.parse(event.time));
      }
      if (event.type !== 'tool_result') continue;
      const endedAt = Date.parse(event.time);
      const started = calledAt.get(`${attemptId} ${event.call_id}`) ?? endedAt;
      const took = event.duration_ms ?? Math.max(endedAt - started, 0);
      total.set(attemptId, (total.get(attemptId) ?? 0) + took);
    }
  }
  return total;
}
