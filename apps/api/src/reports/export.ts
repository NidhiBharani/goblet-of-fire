import { profileSelection, recordedProfile } from '../profiles/versions.js';
import { taskSets } from './versions.js';
import { decisions } from './decisions.js';
import {
  isGradeResult,
  parseComparisonRequest,
  parseComparisonResult,
  type ComparedTrial,
} from '@goblet/contracts';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { readConfigVersions } from '../configs/config-versions.js';
import {
  endedStates,
  readComparisonRequest,
  readTrials,
} from '../experiments/comparison-request.js';
import { planSchema } from '../experiments/plan.js';
import { trialCosts } from '../experiments/spend.js';
import { isId } from '../is-id.js';
import type { TrialResult } from '../trials/trial.schema.js';
import { latestRevisions, officialScore, storedResults } from '../judge/score-versions.js';
import { changesSchema, excludedSchema } from '../judge/judge.schema.js';
import { z } from 'zod';
import type { VersionContent } from '../tasks/task.schema.js';
import { readContent } from '../tasks/versions.js';
import type { Db } from '../trail/sources.js';
import type { ExperimentExport, ExportQuery } from './export.schema.js';

/** Allowlist the score fields. Check evidence and judge quotes can repeat protected text. */
function marks(value: unknown) {
  if (!isGradeResult(value)) return null;
  const rubric = value.rubric_result;
  return {
    passed: value.passed,
    score: value.score,
    passMark: value.pass_mark,
    parts: value.parts,
    checks: value.checks.map(({ name, outcome }) => ({ name, outcome })),
    rubric: rubric
      ? {
          score: rubric.score,
          passed: rubric.passed,
          passMark: rubric.pass_mark,
          marks: rubric.marks.map(({ id, met, weight, required }) => ({
            id,
            met,
            weight,
            required,
          })),
        }
      : null,
  };
}

function trialMarks(value: unknown) {
  if (!isGradeResult(value)) return null;
  return {
    ...marks(value),
    stoppedAt: value.stopped_at,
    assessments: value.assessments?.map((row) => ({
      step: row.step,
      status: row.status,
      weight: row.weight,
      required: row.required,
      stopOnFailure: row.stop_on_failure,
      grade: marks(row.grade),
    })),
  };
}

function rules({
  passMark,
  scoring,
  criteria,
  checks,
}: Pick<VersionContent, 'passMark' | 'scoring' | 'criteria' | 'checks'>) {
  return {
    passMark,
    scoring,
    criteria: criteria.map(({ id, text, weight, required }) => ({ id, text, weight, required })),
    checks: checks.map(({ name, type, weight, required }) => ({ name, type, weight, required })),
  };
}

export async function download(
  db: Db,
  projectId: string,
  id: string,
  leftOut: boolean,
  scoring: ExportQuery['scoring'],
) {
  if (!isId(id)) throw new NotFoundException();
  const e = await db.experiment.findFirst({
    where: { id, projectId },
    include: {
      results: true,
      runs: {
        select: { id: true, number: true, configVersionId: true },
        orderBy: { number: 'asc' },
      },
    },
  });
  if (!e) throw new NotFoundException();
  if (!endedStates.includes(e.state) || !e.results || e.seed === null)
    throw new ConflictException('Wait for results before exporting.');
  const original = scoring === 'original';
  const official = original ? null : await officialScore(db, id);
  const scoreVersion = official?.number ?? 1;
  const revision = original
    ? undefined
    : (await latestRevisions(db, [id])).get(id + ':' + String(scoreVersion));
  const cutoff = revision?.cutoff ?? official?.scoredAt ?? true;
  const forms = storedResults.extend({ request: z.unknown().optional() });
  const recorded = official && scoreVersion > 1 ? forms.parse(official.results) : e.results;
  const results = revision ? forms.parse(revision.results) : recorded;
  const plan = planSchema.parse(e.plan);
  const taskSet = plan.taskSetVersionId
    ? ((await taskSets(db, projectId, [plan.taskSetVersionId])).get(plan.taskSetVersionId) ?? null)
    : null;
  const configs = await readConfigVersions(db, {
    config: { projectId },
    runs: { some: { experimentId: id } },
  });
  const rows = await db.trial.findMany({
    where: { projectId, run: { experimentId: id } },
    orderBy: { place: 'asc' },
    select: {
      id: true,
      runId: true,
      place: true,
      index: true,
      state: true,
      taskVersionId: true,
      configVersionId: true,
      modelEntryVersionId: true,
      profileVersionId: true,
      profileVersion: profileSelection,
      scores: {
        ...(original ? { where: { number: 1 } } : {}),
        orderBy: { number: 'asc' },
        select: {
          number: true,
          taskVersionId: true,
          ending: true,
          grade: true,
          judgeModelEntryId: true,
          realModel: true,
        },
      },
      attempts: { orderBy: { number: 'desc' }, take: 1, select: { ending: true } },
    },
  });
  const versions = await db.taskVersion.findMany({
    where: {
      id: { in: rows.flatMap((r) => [r.taskVersionId, ...r.scores.map((s) => s.taskVersionId)]) },
      task: { projectId },
    },
    include: { task: { select: { agentId: true, name: true } } },
  });
  const tasks = versions.map((v) => {
    const content = readContent(v);
    return {
      id: v.id,
      taskId: v.taskId,
      number: v.number,
      name: v.task.name,
      agentId: v.task.agentId,
      question: v.question,
      contentHash: v.contentHash,
      ...rules(content),
      taskWeight: content.taskWeight,
      overallPassMark: content.overallPassMark,
      steps: content.steps.map((step, i) => ({
        position: i + 1,
        prompt: step.prompt,
        session: step.session,
        resetWorkspace: step.resetWorkspace,
        weight: step.weight,
        required: step.required,
        stopOnFailure: step.stopOnFailure,
        ...rules(step),
      })),
    };
  });
  const request = results.request
    ? parseComparisonRequest(results.request)
    : {
        ...(await readComparisonRequest(db, id, undefined, official, cutoff)),
        awaiting_diagnosis: 'count_as_failures' as const,
      };
  const included = new Set(request.tasks.map((t) => t.task));
  const cost = await trialCosts(db, id);
  const compared = new Map<string, ComparedTrial>();
  const effective = new Map<string, TrialResult>();
  await readTrials(db, id, scoreVersion, cutoff, undefined, { byId: compared, effective });
  const trials = rows.map(({ scores, attempts, profileVersion, ...t }) => {
    const figures = compared.get(t.id);
    const excluded = !included.has(t.taskVersionId);
    const ending = attempts[0]?.ending ?? null;
    return {
      ...t,
      profile: recordedProfile(profileVersion),
      ending,
      excluded,
      result: excluded ? null : (effective.get(t.id) ?? null),
      scores: scores.map(({ grade, ...fields }) => ({ ...fields, grade: trialMarks(grade) })),
      agentCostUsd: cost(t.id, 'agent'),
      judgeCostUsd: cost(t.id, 'judge'),
      durationMs: figures?.duration_ms ?? null,
      tokens: figures?.tokens ?? null,
      compared: excluded ? null : (figures ?? null),
    };
  });
  return {
    formatVersion: 1,
    decisions: await decisions(db, id),
    experimentId: id,
    name: e.name,
    plan,
    seed: e.seed,
    configs,
    taskSet,
    runs: e.runs,
    tasks,
    trials,
    scoreVersion,
    awaitingDiagnosis: results.awaitingDiagnosis,
    revisedAt: revision?.cutoff?.toISOString() ?? null,
    recorded: revision
      ? {
          countedAsFailures: parseComparisonResult(recorded.countedAsFailures),
          leftOut: parseComparisonResult(recorded.leftOut),
        }
      : null,
    excluded: excludedSchema.parse(official?.excluded ?? []),
    changes: changesSchema.parse(official?.changes ?? []),
    request: {
      ...request,
      awaiting_diagnosis: leftOut ? ('leave_out' as const) : ('count_as_failures' as const),
    },
    countedAsFailures: parseComparisonResult(results.countedAsFailures),
    leftOut: parseComparisonResult(results.leftOut),
  };
}

function cell(value: unknown) {
  if (value == null) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const safe = /^(?:[\t\r\n]|\s*[=+@-])/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function csv(data: ExperimentExport) {
  const rows = data.trials.map((t) => {
    const task = data.tasks.find((v) => v.id === t.taskVersionId);
    const config = data.configs.find((v) => v.versionId === t.configVersionId);
    const input = data.request.tasks.find((v) => v.task === t.taskVersionId);
    return {
      experiment: data.name,
      decisions: data.decisions,
      experimentId: data.experimentId,
      seed: data.seed,
      scoreVersion: data.scoreVersion,
      excluded: t.excluded,
      revisedAt: data.revisedAt,
      trialId: t.id,
      runId: t.runId,
      place: t.place,
      index: t.index,
      configVersionId: t.configVersionId,
      config: config?.name,
      configVersion: config,
      modelEntryVersionId: t.modelEntryVersionId,
      profileVersionId: t.profileVersionId,
      profile: t.profile?.name ?? 'No profile',
      profileVersionNumber: t.profile?.number,
      taskSetVersionId: data.plan.taskSetVersionId,
      taskSet: data.taskSet?.name,
      taskSetVersionNumber: data.taskSet?.number,
      taskVersionNumber: task?.number,
      taskVersionId: t.taskVersionId,
      task: task?.name,
      main: input?.main,
      groups: input?.groups,
      baseline: data.request.baseline,
      comparisons: data.request.comparisons,
      level: data.request.level,
      minimumDifference: data.request.minimum_difference,
      maximumUnscored: data.request.maximum_unscored,
      sharedMemory: data.request.shared_memory ?? [],
      cancelled: data.request.cancelled,
      awaitingDiagnosis: data.request.awaiting_diagnosis,
      state: t.state,
      ending: t.ending,
      result: t.result,
      scores: t.scores,
      agentCostUsd: t.agentCostUsd,
      judgeCostUsd: t.judgeCostUsd,
      durationMs: t.durationMs,
      tokens: t.tokens,
      compared: t.compared,
    };
  });
  return (
    [
      Object.keys(rows[0] ?? {}).join(','),
      ...rows.map((r) => Object.values(r).map(cell).join(',')),
    ].join('\r\n') + '\r\n'
  );
}
