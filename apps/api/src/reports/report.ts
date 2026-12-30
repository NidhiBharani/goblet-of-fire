import type { Decisions } from './report.schema.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ComparisonResult } from '@goblet/contracts';
import { readConfigVersions } from '../configs/config-versions.js';
import type { ExperimentAnswer } from '../experiments/experiment.schema.js';
import type { Experiments } from '../experiments/experiments.js';
import type { Db } from '../trail/sources.js';
import { fewTasks, limitations } from './limitations.js';
import { snapshotSchema, type ReportSnapshot, type ReportText } from './report.schema.js';
import { reportVersions } from './versions.js';

export async function validateChosen(db: Db, id: string, text: ReportText) {
  const found = await db.trial.count({
    where: { id: { in: text.chosenTrialIds }, run: { experimentId: id } },
  });
  if (found !== text.chosenTrialIds.length)
    throw new BadRequestException('Choose trials of this experiment.');
}

export async function makeReport(
  db: Db,
  experiments: Experiments,
  projectId: string,
  e: ExperimentAnswer,
  text: ReportText,
): Promise<ReportSnapshot> {
  const { id, name, review, plan } = e;
  const results = await experiments.readResults(projectId, id);
  const configs = await readConfigVersions(db, {
    config: { projectId },
    id: {
      in: [
        ...(plan.baselineId ? [plan.baselineId] : []),
        ...plan.compared.map((c) => c.configVersionId),
      ],
    },
  });
  const taskVersions = await reportVersions(db, projectId, plan);
  // Published comparisons are the original verdicts. Follow their recorded trials
  // even after a different score version becomes official.
  const trials =
    e.state === 'completed'
      ? await experiments.readTrials(projectId, id, { scoring: 'recorded', scoreVersion: 1 })
      : [];
  const chosenTrials = text.chosenTrialIds.flatMap((id) => {
    const trial = trials.find((t) => t.id === id);
    return trial ? [{ ...trial, name: trial.taskName }] : [];
  });
  const unscored = trials.filter((t) => t.result?.startsWith('not_scored_')).length;
  const overrides: ReportSnapshot['overrides'] = [...review.overrides];
  return snapshotSchema.parse({
    ...text,
    experimentId: id,
    name,
    hypothesis: plan.hypothesis,
    setup: plan,
    configs,
    taskVersions,
    n: { mainTasks: review.mainTaskCount, tasks: plan.tasks.length, trials: review.trialCount },
    results,
    spend: e.lock ? await experiments.spend(projectId, id) : null,
    chosenTrials,
    overrides,
    ...(await limitations(db, projectId, e, results, unscored)),
  });
}

export function publishable(e: ExperimentAnswer, r: ReportSnapshot) {
  if (e.state !== 'completed' || r.results.state !== 'worked out')
    throw new ConflictException('Wait for the completed experiment and its results.');
  if (
    !r.recommendation ||
    !r.conclusion ||
    r.chosenTrials.length < Math.min(2, r.n.trials) ||
    r.chosenTrials.length !== r.chosenTrialIds.length
  )
    throw new ConflictException(
      'Give a recommendation and conclusion, and choose two or three scored experiment trials, or all if fewer.',
    );
}

export function present(
  r: ReportSnapshot,
  number: number | null,
  published: { at: Date; by: string } | null,
  leftOut: boolean,
  decisions: Decisions = [],
) {
  const form = leftOut ? 'leftOut' : 'countedAsFailures';
  const results = r.results.state === 'worked out' ? r.results : null;
  const comparison: ComparisonResult | null = results?.[form] ?? null;
  const limitations = r.limitations.map((l) => {
    if (l.code === 'few_tasks') return fewTasks(r.setup, comparison);
    if (!leftOut || l.code !== 'trials_not_scored' || !results?.awaitingDiagnosis) return l;
    const count = l.count + results.awaitingDiagnosis;
    return {
      ...l,
      count,
      limits: true,
      words: String(count) + ' trials were not scored, including those awaiting diagnosis.',
    };
  });
  const findings =
    comparison?.comparisons.map(({ reference, config, verdict, stopped_by }) => ({
      reference,
      config,
      verdict,
      words:
        verdict === 'inconclusive'
          ? 'Use the sample size planner for the difference that matters and repeat with more independent main tasks.'
          : verdict === 'no_verdict'
            ? 'No verdict. ' + stopped_by.map((rule) => rule.fix).join(' ')
            : verdict,
    })) ?? [];
  return {
    ...r,
    limitations,
    number,
    decisions,
    publishedAt: published?.at.toISOString() ?? null,
    publishedBy: published?.by ?? null,
    state: number === null ? ('draft' as const) : ('published' as const),
    comparison,
    findings,
  };
}
