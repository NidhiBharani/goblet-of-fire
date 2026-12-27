import { parseComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { officialFigures } from '../judge/score-versions.js';
import { describeEarlier } from '../experiments/follow-up.js';
import { differencesBetween } from '../configs/config-difference.js';
import { readConfigVersions } from '../configs/config-versions.js';
import type { ExperimentAnswer } from '../experiments/experiment.schema.js';
import { planSchema, type Plan } from '../experiments/plan.js';
import type { Results } from '../experiments/results.schema.js';
import { labels, reviewed } from '../reviews/labels.js';
import type { Db } from '../trail/sources.js';
import type { Limitation } from './report.schema.js';

const counted = (count: number) =>
  count === 1 ? '1 earlier experiment' : `${String(count)} earlier experiments`;

export function fewTasks(plan: Plan, comparison: ComparisonResult | null): Limitation {
  const required = plan.sampleSize?.result.simulated.tasks_required;
  const planned = plan.tasks.filter((t) => t.main).length;
  const counts =
    comparison?.comparisons.map(
      (c) =>
        c.stopped_by.find((r) => r.rule === 'too_few_main_tasks')?.main_tasks ??
        c.main_tasks?.tasks ??
        0,
    ) ?? [];
  const count = Math.min(planned, ...counts);
  const limits =
    required === 'too_many' || count < Math.max(10, typeof required === 'number' ? required : 10);
  const words = !comparison
    ? String(planned) + ' main tasks planned.'
    : counts.some((n) => n !== count)
      ? 'Main tasks compared by comparison, in order: ' + counts.join(', ') + '.'
      : String(count) + ' of ' + String(planned) + ' planned main tasks compared.';
  return { code: 'few_tasks', count, limits, words };
}

export async function limitations(
  db: Db,
  projectId: string,
  experiment: ExperimentAnswer,
  results: Results,
  unscored: number,
) {
  const { id, plan, review, lock } = experiment;
  const out: Limitation[] = [];
  function add(code: Limitation['code'], count: number, words: string, limits = count > 0) {
    out.push({ code, count, words, limits });
  }
  out.push(fewTasks(plan, results.state === 'worked out' ? results.countedAsFailures : null));
  const { taskReviews } = await db.experiment.findUniqueOrThrow({
    where: { id },
    select: { taskReviews: true },
  });
  const taskIds = plan.tasks.map((t) => t.taskVersionId);
  const passed = new Set(
    (await labels(db, taskIds, taskReviews))
      .filter((t) => reviewed(t.review))
      .map((t) => t.taskVersionId),
  );
  const missing = taskIds.filter((v) => !passed.has(v)).length;
  add(
    'tasks_not_reviewed',
    missing,
    `${String(missing)} of ${String(plan.tasks.length)} tasks were not reviewed.`,
  );
  add('trials_not_scored', unscored, `${String(unscored)} trials were not scored.`);
  const earlier = lock
    ? await db.experiment.findMany({
        where: { projectId, lockedAt: { lt: new Date(lock.at) } },
        orderBy: { lockedAt: 'asc' },
        select: {
          id: true,
          name: true,
          plan: true,
          copiedFromId: true,
          repeatedFromId: true,
          followsId: true,
        },
      })
    : [];
  const plans = earlier.map((e) => ({ ...e, plan: planSchema.parse(e.plan) }));
  const all = [plan, ...plans.map((e) => e.plan)];
  const versions = await db.taskVersion.findMany({
    where: { id: { in: all.flatMap((p) => p.tasks.map((t) => t.taskVersionId)) } },
    select: { id: true, taskId: true },
  });
  const tasks = new Map(versions.map((v) => [v.id, v.taskId]));
  const configs = await readConfigVersions(db, { config: { projectId }, runs: { some: {} } });
  function parts(p: Plan) {
    const base = configs.find((c) => c.versionId === p.baselineId);
    return p.compared.flatMap((c) => {
      const other = configs.find((v) => v.versionId === c.configVersionId);
      return base && other ? [differencesBetween(base, other).join(',')] : [];
    });
  }
  const changes = parts(plan);
  const used = new Set(plan.tasks.map((t) => tasks.get(t.taskVersionId)));
  const main = new Set(plan.tasks.filter((t) => t.main).map((t) => tasks.get(t.taskVersionId)));
  const related = new Set([id, ...experiment.earlierExperiments.map((e) => e.id)]);
  for (const e of [
    ...plans,
    {
      id,
      followsId: experiment.follows?.id,
      copiedFromId: experiment.copiedFrom?.id,
      repeatedFromId: experiment.repeatedFrom?.id,
    },
  ].reverse()) {
    if (related.has(e.id)) {
      if (e.followsId) related.add(e.followsId);
      if (e.copiedFromId) related.add(e.copiedFromId);
      if (e.repeatedFromId) related.add(e.repeatedFromId);
    }
  }
  let uses = 0;
  const prior = new Map(experiment.earlierExperiments.map((e) => [e.id, e]));
  const matched: typeof plans = [];
  for (const e of plans) {
    if (e.plan.tasks.some((t) => used.has(tasks.get(t.taskVersionId)))) uses++;
    if (
      related.has(e.id) ||
      (e.plan.tasks.some((t) => t.main && main.has(tasks.get(t.taskVersionId))) &&
        parts(e.plan).some((p) => changes.includes(p)))
    )
      if (!prior.has(e.id)) matched.push(e);
  }
  if (matched.length) {
    const ids = matched.map((e) => e.id);
    const official = await officialFigures(db, ids);
    const original = await db.experimentResults.findMany({
      where: { experimentId: { in: ids } },
      select: { experimentId: true, countedAsFailures: true },
    });
    const figures = new Map(original.map((row) => [row.experimentId, row.countedAsFailures]));
    for (const e of matched) {
      const result = official.get(e.id)?.results.countedAsFailures ?? figures.get(e.id);
      prior.set(e.id, describeEarlier(e, result ? parseComparisonResult(result).comparisons : []));
    }
  }
  const attempts = prior.size;
  add('earlier_attempts', attempts, `${counted(attempts)} asked the same question.`);
  add('tasks_used_before', uses, `${counted(uses)} used these tasks.`);
  const overlap =
    results.state === 'worked out' && results.limitations?.some((s) => s.includes('family'));
  add(
    'judge_family_under_test',
    overlap ? 1 : 0,
    overlap
      ? '1 judge shares a model family under test.'
      : '0 judges share a model family under test.',
  );
  const loose = [
    ...new Set([
      ...review.limitations,
      ...(results.state === 'worked out' ? (results.limitations ?? []) : []),
    ]),
  ].filter((s) => !s.includes('family'));
  if (loose.length) add('looser_analysis', loose.length, loose.join(' '));
  const several = review.comparisons.filter((c) => c.finding === 'several differences');
  if (several.length)
    add(
      'several_changes',
      several.length,
      several
        .map(
          (c) =>
            (plan.compared.find((v) => v.configVersionId === c.configVersionId)?.label ??
              'Config') +
            ' changes ' +
            c.differences.join(', ') +
            '.',
        )
        .join(' '),
    );
  const outside = await db.trial.count({
    where: { run: { experimentId: id }, networkPolicy: { in: ['limited', 'internet'] } },
  });
  if (outside)
    add('outside_access', outside, 'Outside network access makes these trials less repeatable.');
  if (
    results.state === 'worked out' &&
    ((results.scoreVersion ?? 1) > 1 || ('revised' in results && results.revised))
  )
    add('revised_results', 1, 'The results have been revised since completion.');
  return { limitations: out, earlierExperiments: [...prior.values()] };
}
