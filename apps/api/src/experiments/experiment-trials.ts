import { effectiveResult, countsAs, resultFields } from '../trials/effective-result.js';
import { categorySchema, labelSchema, type TrialFilters } from '../trials/failures.schema.js';
import { backfill } from '../trials/classify.js';
import { officialScore, scoringTasks, trialScoring } from '../judge/score-versions.js';
import { readContent } from '../tasks/versions.js';
import type { Plan } from './plan.js';
import type { Prisma } from '../generated/prisma/client.js';
import { retainEvidence } from '../trials/retention.js';
import { awaitingGrading } from '../trials/awaits-grading.js';
import { notScored, running, unfinished, waiting } from '../trials/unfinished.js';
import type { ExperimentAnswer, ExperimentTrial } from './experiment.schema.js';

type TrialCounts = NonNullable<ExperimentAnswer['lock']>['trials'];

/**
 * How far the trials of an experiment are. Nothing here says how many passed: that stays hidden
 * until every trial has a result. The transaction must see one moment.
 */
export async function countTrials(
  transaction: Prisma.TransactionClient,
  experimentId: string,
  corrections?: Map<string, number>,
): Promise<TrialCounts> {
  const count = async (which: Prisma.TrialWhereInput) =>
    transaction.trial.count({ where: { AND: [{ run: { experimentId } }, which] } });
  const all = await count({});
  const official = await officialScore(transaction, experimentId);
  const corrected = await transaction.trial.findMany({
    where: {
      run: { experimentId },
      OR: [
        { diagnoses: { some: {} } },
        ...(official && official.number > 1
          ? [{ scores: { some: { number: official.number } } }]
          : []),
      ],
    },
    select: {
      configVersionId: true,
      ...resultFields(official?.number ?? 1),
      attempts: { orderBy: { number: 'desc' }, take: 1, select: { ending: true } },
    },
  });
  const delta = corrected.reduce((n, t) => {
    const original = t.attempts[0]?.ending;
    const change =
      Number(countsAs(effectiveResult(original, t.scores[0], t.diagnoses[0])) === 'not-scored') -
      Number(countsAs(original ?? null) === 'not-scored');
    if (corrections)
      corrections.set(t.configVersionId, (corrections.get(t.configVersionId) ?? 0) + change);
    return n + change;
  }, 0);
  const without = {
    running: await count(running),
    waiting: await count(waiting),
    notScored: (await count(notScored)) + delta,
    cancelled: await count({ state: 'cancelled' }),
  };
  return {
    finished: all - without.running - without.waiting - without.notScored - without.cancelled,
    ...without,
  };
}

/**
 * Ends every trial of an experiment that has no trial result as cancelled, with the attempt it has
 * going. The orchestrator then finds that attempt cancelled and removes its container.
 */
export async function cancelTrials(
  transaction: Prisma.TransactionClient,
  experimentId: string,
  settings: Plan['inspection'],
): Promise<void> {
  // First the locks: a trial that is just getting its result is seen here with it, or not at all.
  await transaction.$executeRaw`
    SELECT 1 FROM "Trial"
    WHERE "runId" IN (SELECT "id" FROM "Run" WHERE "experimentId" = ${experimentId}::uuid)
      AND "state" NOT IN ('graded', 'fault')
    FOR UPDATE`;
  await transaction.trial.updateMany({
    where: { AND: [{ run: { experimentId } }, unfinished] },
    data: { state: 'cancelled' },
  });
  await transaction.attempt.updateMany({
    where: {
      trial: { state: 'cancelled', run: { experimentId } },
      OR: [{ state: 'running' }, awaitingGrading],
    },
    data: { state: 'cancelled', ending: null, reason: null },
  });
  // This must also cover abandoned containers and attempts waiting for grading or a retry.
  await retainEvidence(
    transaction,
    { state: 'cancelled', run: { experimentId }, attempts: { some: {} } },
    settings,
    false,
  );
}

/** Every trial of an experiment in its run order, each with where it is and no result. */
export async function readRunOrder(
  database: Prisma.TransactionClient,
  experimentId: string,
  q: TrialFilters,
  plan?: Plan,
): Promise<ExperimentTrial[]> {
  if (!plan && Object.keys(q).length) return [];
  const { version: official, cutoff } = plan
    ? await trialScoring(database, experimentId, q)
    : { version: null, cutoff: false };
  const tasks = plan && official ? await scoringTasks(database, plan, official) : null;
  const main = new Set(plan?.tasks.filter((t) => t.main).map((t) => t.taskVersionId));

  const runs = await database.run.findMany({ where: { experimentId } });
  const numbers = new Map(runs.map(({ id, number }) => [id, number]));
  const trials = await database.trial.findMany({
    where: { run: { experimentId } },
    select: {
      id: true,
      runId: true,
      place: true,
      configVersionId: true,
      profileVersionId: true,
      taskVersionId: true,
      index: true,
      state: true,
    },
    orderBy: { place: 'asc' },
  });
  // By itself: reading it with the trials would name each of them in one query, and they can be many.
  const attempts = await database.attempt.findMany({
    where: { number: 1, trial: { run: { experimentId } } },
    select: { trialId: true, startedAt: true },
  });
  const starts = new Map(attempts.map(({ trialId, startedAt }) => [trialId, startedAt]));
  const order = trials.map(({ runId, place, ...trial }) => ({
    ...trial,
    place: place ?? 0,
    round: Math.ceil((place ?? 0) / runs.length),
    runNumber: numbers.get(runId ?? '') ?? 0,
    startedAt: starts.get(trial.id)?.toISOString() ?? null,
  }));
  if (!plan) return order;
  const rows = await database.trial.findMany({
    where: { run: { experimentId } },
    select: {
      id: true,
      ...resultFields(official?.number ?? 1, cutoff),
      labels: {
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
      },
      taskVersion: { select: { task: true } },
      configVersion: { select: { configId: true, config: { select: { name: true } } } },
      attempts: { take: 1, orderBy: { number: 'desc' }, select: { ending: true } },
    },
  });
  const details = new Map(rows.map((r) => [r.id, r]));
  const selected: ExperimentTrial[] = [];
  for (const t of order) {
    const row = details.get(t.id);
    const version = tasks?.get(t.taskVersionId);
    if (!row || (tasks && !version)) continue;
    const { agentId, id: taskId, measures } = row.taskVersion.task;
    const isMain = main.has(t.taskVersionId);
    if (
      (q.config && q.config !== t.configVersionId && q.config !== row.configVersion.configId) ||
      (q.task && q.task !== taskId && q.task !== t.taskVersionId && q.task !== version?.id) ||
      (q.agent && q.agent !== agentId) ||
      (q.main !== undefined && q.main !== isMain) ||
      (q.measure && q.measure !== measures)
    )
      continue;
    if (q.grader && version) {
      const content = readContent(version);
      if (
        ![...content.steps, content].some((r) =>
          q.grader === 'rubric' ? r.criteria.length : r.checks.some((c) => c.type === q.grader),
        )
      )
        continue;
    }
    // One that was cancelled between two attempts has no result, whatever the first ended with.
    const result =
      t.state === 'cancelled'
        ? null
        : effectiveResult(row.attempts[0]?.ending, row.scores[0], row.diagnoses[0]);
    const awaiting = result === 'failed_awaiting_diagnosis';
    const mode = q['awaiting-diagnosis'];
    if (((mode === 'true' || mode === 'only') && !awaiting) || (mode === 'false' && awaiting))
      continue;
    const count = countsAs(result, mode === 'left-out');
    const wanted = q['counts-as'];
    if (wanted && (wanted === 'scored' ? count === 'not-scored' || !count : count !== wanted))
      continue;
    if (result?.startsWith('failed_') && !row.labels.length) {
      await backfill(database, t.id);
      row.labels = await database.failureLabel.findMany({ where: { trialId: t.id } });
    }
    const label =
      row.labels.find((l) => l.source === 'person') ?? row.labels.find((l) => l.source === 'rule');
    const category = result?.startsWith('failed_')
      ? categorySchema.parse(label?.category ?? 'unknown')
      : null;
    if (q.category && q.category !== category) continue;
    const advice = row.labels.find((l) => l.source === 'suggestion');
    selected.push({
      ...t,
      scoreVersion: official?.number ?? 1,
      taskName: row.taskVersion.task.name,
      configName: row.configVersion.config.name,
      suggestion: advice ? labelSchema.parse({ ...advice, at: advice.at.toISOString() }) : null,
      ...(agentId ? { agentId } : {}),
      taskId,
      main: isMain,
      result,
      countsAs: count,
      category,
    });
  }
  return selected;
}
