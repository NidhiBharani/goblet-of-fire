import type { ComparedTrial } from '@goblet/contracts';
import { countsAs } from '../experiments/comparison-request.js';
import { rubrics } from '../judge/assessments.js';
import { sameRealModel } from '../models/versions.js';
import { readContent } from '../tasks/versions.js';
import type { TrialResult } from '../trials/trial.schema.js';
import type { CheckReply } from './check-reply.js';
import type { RecordedRun, RecordedRuns, UsedVersion } from './read-runs.js';
import type { Filters } from './runs.schema.js';

interface LeftOut {
  why: string;
  /** Whether a rescore would bring the task back, with no new run. */
  rescore: boolean;
}

/** A reply whose checks changed since it was scored. */
interface PendingGrade {
  trial: ComparedTrial;
  trialId: string;
  taskVersionId: string;
  scoreNumber: number;
}

/** The endings that a grader decided, so another version of the task can change them. */
const graded: TrialResult[] = [
  'passed',
  'failed_wrong_result',
  'failed_awaiting_diagnosis',
  'not_scored_judge_fault',
];

/** Whether a trial counts in the figures under the chosen form (ADR-0011). */
export function isScored(trial: ComparedTrial | undefined, q: Filters): trial is ComparedTrial {
  if (!trial || trial.result === 'not_scored') return false;
  return trial.result !== 'awaiting_diagnosis' || q['awaiting-diagnosis'] !== 'left-out';
}

/**
 * Splits the tasks of these runs into those that count on every side and those left out, with the
 * reason. Replies whose checks changed are graded again, and their trials get the new result.
 */
export async function shareTasks(
  { runs, versions, judge, trials }: RecordedRuns,
  checks: CheckReply,
  q: Filters,
  byExperiment: boolean,
) {
  const current = q.scoring === 'current';
  const sharedTasks: { experimentId?: string; taskId: string; name: string; rescored: boolean }[] =
    [];
  const leftOutTasks: ({ experimentId?: string; taskId: string; name: string } & LeftOut)[] = [];
  const scopes = Map.groupBy(runs, ({ run }) => (byExperiment ? run.experimentId : undefined));
  for (const [experimentId, together] of scopes) {
    const members = new Set(together.flatMap(({ tasks }) => [...tasks.keys()]));
    for (const [taskId, { name }] of versions.tasks) {
      if (!members.has(taskId)) continue;
      const task = { ...(experimentId && { experimentId }), taskId, name };
      const pending: PendingGrade[] = [];
      const leftOut = await whyLeftOut(taskId, together, pending);
      if (leftOut) leftOutTasks.push({ ...task, ...leftOut });
      else sharedTasks.push({ ...task, rescored: pending.length > 0 });
    }
  }
  return { sharedTasks, leftOutTasks };

  /** Grades the pending replies only once nothing else keeps the task out. */
  async function whyLeftOut(
    taskId: string,
    together: RecordedRun[],
    pending: PendingGrade[],
  ): Promise<LeftOut | null> {
    const first = together[0]?.tasks.get(taskId);
    for (const recorded of together) {
      const used = recorded.tasks.get(taskId);
      if (!used || !first) return { why: 'Not in every run.', rescore: false };
      if (recorded.excluded?.has(used.id))
        return { why: 'Excluded from the official score version.', rescore: false };
      const target = current ? versions.inUse.get(taskId) : used;
      if (!target) return { why: 'No ready version is in use.', rescore: false };
      if (used.hash.question !== first.hash.question || used.hash.question !== target.hash.question)
        return { why: 'The question changed. Rerun this task.', rescore: false };
      if (!current || !recorded.ended) continue;
      const found = pendingGrades(recorded, used, target);
      if (found === 'rescore')
        return {
          why: 'The current judge has not marked every reply with this rubric.',
          rescore: true,
        };
      pending.push(...found);
    }
    for (const { trial, trialId, taskVersionId, scoreNumber } of pending) {
      const result = await checks.grade(trialId, taskVersionId, scoreNumber);
      if (result === 'rerun')
        return {
          why: 'A required step or its evidence is missing. Rerun this task.',
          rescore: false,
        };
      if (result === 'rescore')
        return {
          why: 'The current judge has not marked the revised sequence of steps.',
          rescore: true,
        };
      trial.result = countsAs(result);
    }
    // A task with no score on one side cannot contribute to either total.
    const unscored = ({ run, ended, tasks }: RecordedRun) =>
      ended &&
      !run.trials.some(
        (t) => t.taskVersionId === tasks.get(taskId)?.id && isScored(trials.get(t.id), q),
      );
    if (together.length > 1 && together.some(unscored))
      return { why: 'No scored trial in one or more runs.', rescore: false };
    return null;
  }

  /** The replies to grade with the target's checks, or `rescore` when a judge has to mark one. */
  function pendingGrades(
    { run, plan, score: selected, number }: RecordedRun,
    used: UsedVersion,
    target: UsedVersion,
  ): PendingGrade[] | 'rescore' {
    const judged = rubrics(readContent(target));
    const otherPassMark = judged.some(
      (r) => (plan.analysis.rubricPassMark ?? r.passMark) !== r.passMark,
    );
    const judgeModel = (judge ?? selected)?.realModel;
    const judgeEntryId = judge?.modelEntryId ?? selected?.judgeModelEntryId;
    const pending: PendingGrade[] = [];
    for (const { id, taskVersionId, scores } of run.trials) {
      const trial = trials.get(id);
      const score = scores.find((s) => s.number === number);
      if (taskVersionId !== used.id || !trial || !score) continue;
      // A diagnosis decides over any grade.
      if (trial.result !== countsAs(score.ending) || !graded.includes(score.ending)) continue;
      const marked = versions.byId.get(score.taskVersionId)?.hash;
      const changed =
        marked?.criteria !== target.hash.criteria ||
        marked?.reasoning !== target.hash.reasoning ||
        marked?.answer !== target.hash.answer;
      const differentJudge =
        !selected?.oracle &&
        (score.judgeModelEntryId !== judgeEntryId ||
          !judgeModel ||
          !sameRealModel(score.realModel, judgeModel));
      if (judged.length > 0) {
        const unmarked = score.ending === 'not_scored_judge_fault';
        if (changed || differentJudge || unmarked || otherPassMark) return 'rescore';
      }
      if (changed || marked?.checks !== target.hash.checks)
        pending.push({ trial, trialId: id, taskVersionId: target.id, scoreNumber: score.number });
    }
    return pending;
  }
}
