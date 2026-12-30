import { runUsage } from '../reports/trace-cost.js';
import type { Experiment, Prisma } from '../generated/prisma/client.js';
import { officialScore, scoringTasks } from '../judge/score-versions.js';
import { countsAs, effectiveResult, resultFields } from '../trials/effective-result.js';
import { planSchema } from './plan.js';

// Mirror the results table's final attempts and scoring, separate from billed spend.
export async function traceEstimates(db: Prisma.TransactionClient, experiment: Experiment) {
  const experimentId = experiment.id;
  const runs = await db.run.findMany({ where: { experimentId }, select: { id: true } });
  const usage = await runUsage(
    db,
    runs.map((r) => r.id),
  );
  if (![...usage.values()].some((row) => row.priced)) return undefined;
  const score = await officialScore(db, experimentId);
  const selected =
    score && score.number > 1
      ? await scoringTasks(db, planSchema.parse(experiment.plan), score)
      : null;
  const trials = await db.trial.findMany({
    where: {
      run: { experimentId },
      state: { not: 'cancelled' },
      ...(selected && { taskVersionId: { in: [...selected.keys()] } }),
    },
    select: {
      configVersionId: true,
      id: true,
      ...resultFields(score?.number ?? 1),
      attempts: {
        orderBy: { number: 'desc' },
        take: 1,
        select: {
          ending: true,
        },
      },
    },
  });
  const sum = (leaveOut: boolean) => {
    const totals = new Map<
      string,
      { trials: number; passed: number; calls: number; priced: number; usd: number }
    >();
    for (const trial of trials) {
      const attempt = trial.attempts[0];
      if (!attempt) continue;
      const result = countsAs(
        effectiveResult(attempt.ending, trial.scores[0], trial.diagnoses[0]),
        leaveOut,
      );
      if (!result || result === 'not-scored') continue;
      const total = totals.get(trial.configVersionId) ?? {
        trials: 0,
        passed: 0,
        calls: 0,
        priced: 0,
        usd: 0,
      };
      total.trials++;
      if (result === 'passed') total.passed++;
      const row = usage.get(trial.id);
      total.calls += row?.calls ?? 0;
      total.priced += row?.priced ?? 0;
      total.usd += row?.usd ?? 0;
      totals.set(trial.configVersionId, total);
    }
    return Object.fromEntries(totals);
  };
  return { countedAsFailures: sum(false), leftOut: sum(true) };
}
