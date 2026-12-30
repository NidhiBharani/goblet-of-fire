import type { Database } from '../database/database.js';
import { copyMatrix } from './matrix.js';
import { officialFigures } from '../judge/score-versions.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { parseComparisonResult, type ComparisonOutcome } from '@goblet/contracts';
import { toJson } from '../database/to-json.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LONGEST_NAME, type ExperimentAnswer } from './experiment.schema.js';
import { noSuchExperiment } from './no-such-experiment.js';
import type { FollowUp, FollowUpAnswer } from './options.schema.js';
import {
  comparisonLabel,
  effectivePlan,
  plannedComparisons,
  planSchema,
  type Plan,
} from './plan.js';
import type { SampleSizePlanner } from './sample-size-planner.js';

async function verdicts(
  db: Prisma.TransactionClient,
  experiment: { id: string; results: { countedAsFailures: unknown } | null },
) {
  const official = (await officialFigures(db, [experiment.id])).get(experiment.id);
  const results = official?.results ?? experiment.results;
  return results ? parseComparisonResult(results.countedAsFailures).comparisons : [];
}

/** Immediate predecessor first. Use the recorded verdicts, also for the report. */
export async function earlierExperiments(
  db: Prisma.TransactionClient,
  projectId: string,
  followsId: string | null,
) {
  const history: ExperimentAnswer['earlierExperiments'] = [];
  const seen = new Set<string>();
  while (followsId && !seen.has(followsId)) {
    seen.add(followsId);
    const attempt = await db.experiment.findUniqueOrThrow({
      where: { id: followsId, projectId },
      include: { results: true },
    });
    history.push(describeEarlier(attempt, await verdicts(db, attempt)));
    followsId = attempt.followsId;
  }
  return history;
}

export async function followUp(
  db: Database,
  planner: SampleSizePlanner,
  projectId: string,
  id: string,
  ownerId: string,
  { gapPoints, comparison: selected }: FollowUp,
): Promise<FollowUpAnswer> {
  const first = await db.experiment.findUnique({
    where: { id, projectId },
    include: { results: true },
  });
  if (!first) throw noSuchExperiment();
  const comparison =
    first.state === 'completed' && first.results
      ? (await verdicts(db, first)).find(
          (c) =>
            c.verdict === 'inconclusive' &&
            (!selected ||
              (selected.referenceId === c.reference && selected.configVersionId === c.config)),
        )
      : null;
  if (!comparison?.main_tasks)
    throw new ConflictException(
      'Choose a completed comparison that needs more evidence for a follow-up.',
    );
  const plan = effectivePlan(first);
  const baselinePassRate = comparison.main_tasks.baseline_pass_rate;
  const gap = gapPoints / 100;
  // The gap is looked for on the side where it was observed, when the pass rate has room for it.
  const [up, down] = [baselinePassRate + gap, baselinePassRate - gap];
  const fell = comparison.main_tasks.config_pass_rate < baselinePassRate;
  const expectedPassRate = (fell && down >= 0) || up > 1 ? down : up;
  const mainTasks = plan.tasks.filter((t) => t.main).length;
  const comparisons = plannedComparisons(plan);
  if (
    expectedPassRate < 0 ||
    mainTasks > 2000 ||
    comparisons > 100 ||
    plan.trialsPerTask.main > 1000
  )
    throw new BadRequestException('The gap or design is outside the sample size planner’s range.');
  const ask = (trials: number) =>
    planner.plan({
      trials,
      baselinePassRate,
      expectedPassRate,
      mainTasks,
      comparedConfigs: plan.compared.length,
      plannedComparisons: comparisons,
    });
  let size = await ask(plan.trialsPerTask.main);
  if (size.result.simulated.main_tasks === 'too_few' && size.request.trials < 1000) {
    // Search within the planner's range. When repetitions cannot suffice, report the shortfall.
    let low = size.request.trials;
    size = await ask(1000);
    while (size.result.simulated.main_tasks === 'sufficient' && size.request.trials > low + 1) {
      const middle = Math.floor((low + size.request.trials) / 2);
      const candidate = await ask(middle);
      if (candidate.result.simulated.main_tasks === 'sufficient') size = candidate;
      else low = middle;
    }
  }
  const required = size.result.simulated.tasks_required;
  if (required === 'no_gap') throw new BadRequestException('Choose a larger gap.');
  const atLeast = required === 'too_many';
  const missingTasks = Math.max(
    0,
    (atLeast ? size.result.method.most_tasks + 1 : required) - mainTasks,
  );
  const reason = `Follow-up for a gap of ${String(gapPoints)} points. ${atLeast ? 'At least ' : ''}${String(missingTasks)} additional main tasks needed.`;
  plan.trialsPerTask.main = size.request.trials;
  plan.sampleSize = { ...size, reason };
  const draft = await db.$transaction(
    async (tx) => {
      await copyMatrix(tx, projectId, ownerId, plan);
      return tx.experiment.create({
        data: {
          projectId,
          name: `Follow-up to ${first.name}`.slice(0, LONGEST_NAME).toWellFormed(),
          ownerId,
          createdById: ownerId,
          followsId: id,
          variable: first.variable,
          plan: toJson(plan),
        },
      });
    },
    { timeout: 60000 },
  );
  return { id: draft.id, missingTasks, atLeast, trialsPerMainTask: size.request.trials };
}

export function describeEarlier(
  { id, name, plan }: { id: string; name: string; plan: unknown },
  comparisons: ComparisonOutcome[],
) {
  return { id, name, verdicts: describeVerdicts(planSchema.parse(plan), comparisons) };
}

/** Each comparison of a plan with what it recorded, for lists of experiments. */
export function describeVerdicts(plan: Plan, comparisons: ComparisonOutcome[]) {
  return comparisons.map((comparison) => {
    const { reference, config, verdict, main_tasks } = comparison;
    return {
      referenceId: reference,
      configVersionId: config,
      label: comparisonLabel(plan, reference, config),
      verdict,
      points: main_tasks?.points ?? null,
      mainTasks: comparedMainTasks(comparison),
    };
  });
}

/** How many main tasks were compared. Without a difference, the rule that stopped it has the count. */
export function comparedMainTasks({ stopped_by, main_tasks }: ComparisonOutcome): number | null {
  const tooFew = stopped_by.find((reason) => reason.rule === 'too_few_main_tasks');
  return tooFew?.main_tasks ?? main_tasks?.tasks ?? null;
}
