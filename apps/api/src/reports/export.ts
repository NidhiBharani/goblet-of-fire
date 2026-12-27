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
import { readContent } from '../tasks/versions.js';
import type { Db } from '../trail/sources.js';
import type { ExperimentExport } from './export.schema.js';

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

export async function download(db: Db, projectId: string, id: string, leftOut: boolean) {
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
  const plan = planSchema.parse(e.plan);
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
      scores: {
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
    const { checks, criteria, passMark, scoring } = readContent(v);
    return {
      id: v.id,
      taskId: v.taskId,
      number: v.number,
      name: v.task.name,
      agentId: v.task.agentId,
      question: v.question,
      contentHash: v.contentHash,
      passMark,
      scoring,
      criteria: criteria.map(({ id, text, weight, required }) => ({ id, text, weight, required })),
      checks: checks.map(({ name, type, weight, required }) => ({ name, type, weight, required })),
    };
  });
  const original = await db.scoreVersion.findFirst({ where: { experimentId: id, number: 1 } });
  const request = e.results.request
    ? parseComparisonRequest(e.results.request)
    : {
        ...(await readComparisonRequest(db, id, undefined, original ?? undefined)),
        awaiting_diagnosis: 'count_as_failures' as const,
      };
  const cost = await trialCosts(db, id);
  const compared = new Map<string, ComparedTrial>();
  await readTrials(db, id, 1, undefined, compared);
  const official = await db.scoreVersion.findFirst({
    where: { experimentId: id, official: true },
    select: { number: true },
  });
  const trials = rows.map(({ scores, attempts, ...t }) => {
    const figures = compared.get(t.id);
    const ending = attempts[0]?.ending ?? null;
    return {
      ...t,
      ending,
      result: scores.find((s) => s.number === (official?.number ?? 1))?.ending ?? ending,
      scores: scores.map(({ grade, ...fields }) => ({ ...fields, grade: marks(grade) })),
      agentCostUsd: cost(t.id, 'agent'),
      judgeCostUsd: cost(t.id, 'judge'),
      durationMs: figures?.duration_ms ?? null,
      tokens: figures?.tokens ?? null,
      compared: figures ?? null,
    };
  });
  return {
    formatVersion: 1,
    experimentId: id,
    name: e.name,
    plan,
    seed: e.seed,
    configs,
    runs: e.runs,
    tasks,
    trials,
    scoreVersion: official?.number ?? 1,
    request: {
      ...request,
      awaiting_diagnosis: leftOut ? ('leave_out' as const) : ('count_as_failures' as const),
    },
    countedAsFailures: parseComparisonResult(e.results.countedAsFailures),
    leftOut: parseComparisonResult(e.results.leftOut),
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
      experimentId: data.experimentId,
      seed: data.seed,
      trialId: t.id,
      runId: t.runId,
      place: t.place,
      index: t.index,
      configVersionId: t.configVersionId,
      config: config?.name,
      configVersion: config,
      modelEntryVersionId: t.modelEntryVersionId,
      profileVersionId: t.profileVersionId,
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
