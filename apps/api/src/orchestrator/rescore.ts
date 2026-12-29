import { AwaitingOracle } from '../judge/oracle-marks.js';
import type { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { readComparisonRequest } from '../experiments/comparison-request.js';
import { planSchema } from '../experiments/plan.js';
import { workOutResults } from '../experiments/work-out-results.js';
import { filesOmitted } from '../judge/assessments.js';
import { scoringTasks } from '../judge/score-versions.js';
import { judgeChoice } from '../judge/judge-choice.js';
import { sameRealModel } from '../models/versions.js';
import type { Settings } from '../settings.js';
import { trialTermsSchema } from '../trials/trial.schema.js';
import { RerunRequired, type TrialGrader } from './trial-grader.js';

/** Each saved trial score is a checkpoint. No attempt is started or changed here. */
export async function rescore(db: Database, settings: Settings, grader: TrialGrader, id: string) {
  const version = await db.scoreVersion.findFirst({
    where: { id, state: { in: ['waiting', 'running'] } },
  });
  if (!version) return;
  const { experimentId, number, judgeModelEntryId } = version;
  const experiment = await db.experiment.findUniqueOrThrow({ where: { id: experimentId } });
  const plan = planSchema.parse(experiment.plan);
  const tasks = await scoringTasks(db, plan, version);
  await db.scoreVersion.update({ where: { id }, data: { state: 'running' } });
  const waiting = await db.trial.findMany({
    where: {
      run: { experimentId },
      taskVersionId: { in: [...tasks.keys()] },
      state: { not: 'cancelled' },
      scores: { none: { number } },
    },
    select: { id: true },
    orderBy: { place: 'asc' },
  });
  let awaiting = false;
  for (const { id: trialId } of waiting) {
    const trial = await db.trial.findUniqueOrThrow({
      where: { id: trialId },
      include: { attempts: { orderBy: { number: 'desc' }, take: 1 } },
    });
    const attempt = trial.attempts[0];
    const task = tasks.get(trial.taskVersionId);
    if (!attempt?.ending || !task) throw new Error('Missing saved trial.');
    const { ending, reason } = attempt;
    if (
      ![
        'passed',
        'failed_wrong_result',
        'failed_awaiting_diagnosis',
        'not_scored_judge_fault',
        'failed_out_of_budget',
      ].includes(ending)
    ) {
      await db.trialScore.create({
        data: { trialId, number, taskVersionId: task.id, scoreVersionId: id, ending, reason },
      });
      continue;
    }
    const originalLimit = ending === 'failed_out_of_budget';
    try {
      const score = await grader.score(
        {
          ...attempt,
          ending: originalLimit ? ending : null,
          reason: originalLimit ? reason : null,
        },
        task,
        {
          trialId,
          terms: trialTermsSchema.parse(trial.terms ?? settings.defaultTrialTerms),
          projectId: trial.projectId,
          filesOmitted: filesOmitted(trial.leftOut),
          scoring: version,
          passMark: plan.analysis.rubricPassMark,
        },
      );
      await db.trialScore.create({ data: score });
    } catch (error) {
      if (error instanceof AwaitingOracle) {
        awaiting = true;
        continue;
      }
      if (!(error instanceof RerunRequired)) throw error;
      await db.scoreVersion.update({
        where: { id },
        data: { state: 'failed', error: error.message },
      });
      return;
    }
  }
  if (awaiting) {
    // Marks are only accepted after the whole pass has stopped. One more pass may
    // reveal another step, depending on whether these grades stop the task.
    await db.scoreVersion.update({ where: { id }, data: { state: 'awaiting_marks' } });
    return;
  }
  if (judgeModelEntryId) {
    const judge = await judgeChoice(db, judgeModelEntryId);
    if (
      !judge?.eligible ||
      !judge.realModel ||
      !sameRealModel(version.realModel, judge.realModel)
    ) {
      await db.scoreVersion.update({
        where: { id },
        data: { state: 'failed', error: 'The judge is no longer calibrated.' },
      });
      return;
    }
  }
  const scoredAt = new Date();
  const request = await readComparisonRequest(db, experimentId, undefined, version, scoredAt);
  const results = await workOutResults(settings.gradingUrl, request);
  await db.scoreVersion.update({
    where: { id },
    data: {
      state: 'completed',
      scoredAt,
      results: toJson({
        ...results,
        request: { ...request, awaiting_diagnosis: 'count_as_failures' },
      }),
    },
  });
}
