import { NotFoundException } from '@nestjs/common';
import { parseComparisonResult, type ComparedTrial } from '@goblet/contracts';
import { readConfigVersions } from '../configs/config-versions.js';
import { endedStates, readTrials } from '../experiments/comparison-request.js';
import { planSchema, type Plan } from '../experiments/plan.js';
import { isId } from '../is-id.js';
import { judgeChoice } from '../judge/judge-choice.js';
import { officialFigures } from '../judge/score-versions.js';
import { inUseStates } from '../reviews/labels.js';
import { readContent, snapshot } from '../tasks/versions.js';
import type { Db } from '../trail/sources.js';
import type { Filters } from './runs.schema.js';

type Rows = Awaited<ReturnType<typeof readRows>>['rows'];
type Scoring = Awaited<ReturnType<typeof readScoring>>;
type Versions = Awaited<ReturnType<typeof readVersions>>;
export type RecordedRuns = Awaited<ReturnType<typeof readRuns>>;
export type RecordedRun = RecordedRuns['runs'][number];
export type UsedVersion = Versions['byId'] extends Map<string, infer V> ? V : never;

/** The selected runs with what their experiments recorded, before any task is compared. */
export async function readRuns(db: Db, projectId: string, q: Filters, ids?: string[]) {
  const { rows, configs } = await readRows(db, projectId, q, ids);
  const current = q.scoring === 'current';
  const scoring = await readScoring(db, rows, current);
  const versions = await readVersions(db, projectId, rows, scoring, current);
  const judge = current ? await judgeChoice(db) : null;
  const { trials, gradedFirstTry } = await readScoredTrials(db, rows, scoring);
  const form = q['awaiting-diagnosis'] === 'left-out' ? 'leftOut' : 'countedAsFailures';
  // Run lists always report the overall baseline. A two-run comparison can have its own reference.
  const comparedIds =
    ids?.length === 2 && rows[0]?.experimentId === rows[1]?.experimentId
      ? new Set(rows.map((r) => r.configVersionId))
      : undefined;

  const runs = rows.map((run) => {
    const { experiment, configVersionId } = run;
    const configVersion = configs.find((c) => c.versionId === configVersionId);
    if (!configVersion) throw new NotFoundException();
    const plan = planSchema.parse(experiment.plan);
    const { reference, role } = roleOf(configVersionId, plan, comparedIds);
    const official = scoring.official?.get(experiment.id);
    const number = scoring.numberOf(experiment.id);
    const ended = endedStates.includes(experiment.state);
    const outcomeIn = (results: { countedAsFailures: unknown; leftOut: unknown }) =>
      parseComparisonResult(results[form]).comparisons.find(
        (c) => c.reference === reference && c.config === configVersionId,
      );
    const results = official?.recorded ?? experiment.results;
    return {
      run,
      plan,
      role,
      ended,
      configVersion,
      /** The score version in use here, and its number even when it has no row of its own. */
      score: scoring.versions.find((s) => s.experimentId === experiment.id && s.number === number),
      number,
      excluded: official?.excluded,
      /** The version of each task that this run answered, in the plan's order. Trials are shuffled. */
      tasks: new Map(
        plan.tasks.flatMap(({ taskVersionId }) => {
          const version = versions.byId.get(taskVersionId);
          return version ? [[version.taskId, version] as const] : [];
        }),
      ),
      outcome: ended && results ? outcomeIn(results) : undefined,
      revised: ended && official?.revised ? outcomeIn(official.results) : undefined,
    };
  });
  return { runs, versions, judge, trials, gradedFirstTry };
}

async function readRows(db: Db, projectId: string, q: Filters, ids?: string[]) {
  const selectedRuns = {
    ...(ids ? { id: { in: ids } } : {}),
    ...(q.experiment ? { experimentId: q.experiment } : {}),
  };
  const configs = await readConfigVersions(db, {
    config: { projectId, ...(q.config ? { id: q.config } : {}) },
    ...(q['config-version'] ? { id: q['config-version'] } : {}),
    ...(q.model
      ? isId(q.model)
        ? { modelEntryId: q.model }
        : { modelEntry: { name: q.model } }
      : {}),
    ...(q.harness
      ? isId(q.harness)
        ? { harnessBuildId: q.harness }
        : { harnessBuild: { name: q.harness } }
      : {}),
    runs: { some: selectedRuns },
  });
  const rows = await db.run.findMany({
    where: {
      projectId,
      ...(!ids ? { experiment: { archivedAt: null } } : {}),
      configVersionId: { in: configs.map((c) => c.versionId) },
      ...selectedRuns,
    },
    include: {
      experiment: {
        include: {
          results: true,
          runEvents: {
            where: { type: { in: ['completed', 'cancelled'] } },
            take: 1,
            select: { at: true },
          },
        },
      },
      trials: {
        select: {
          id: true,
          taskVersionId: true,
          modelEntryVersionId: true,
          state: true,
          scores: {
            select: {
              number: true,
              taskVersionId: true,
              judgeModelEntryId: true,
              realModel: true,
              ending: true,
            },
          },
        },
        orderBy: { place: 'asc' },
      },
    },
    orderBy: { number: 'desc' },
  });
  if (ids && rows.length !== ids.length) throw new NotFoundException();
  return { rows, configs };
}

/** The original score of each experiment, or its official one when the current scoring is asked for. */
async function readScoring(db: Db, rows: Rows, current: boolean) {
  const experimentIds = rows.map((r) => r.experimentId);
  const versions = await db.scoreVersion.findMany({
    where: { experimentId: { in: experimentIds }, OR: [{ number: 1 }, { official: true }] },
    select: {
      id: true,
      experimentId: true,
      number: true,
      oracle: true,
      judgeModelEntryId: true,
      realModel: true,
    },
  });
  const official = current ? await officialFigures(db, experimentIds) : null;
  return { versions, official, numberOf: (id: string) => official?.get(id)?.number ?? 1 };
}

async function readVersions(
  db: Db,
  projectId: string,
  rows: Rows,
  { numberOf }: Scoring,
  current: boolean,
) {
  // Repeated trials need the same versions. Never fetch the entire edit history
  // (including private grading material) to compare runs.
  const originalIds = new Set<string>();
  const markedIds = new Set<string>();
  for (const run of rows) {
    const number = numberOf(run.experimentId);
    for (const trial of run.trials) {
      originalIds.add(trial.taskVersionId);
      const score = trial.scores.find((s) => s.number === number);
      if (score) markedIds.add(score.taskVersionId);
    }
  }
  const stored = await db.taskVersion.findMany({
    where: {
      task: { projectId },
      OR: [
        { id: { in: [...originalIds, ...markedIds] } },
        ...(current
          ? [
              {
                state: { state: { in: inUseStates } },
                task: { versions: { some: { id: { in: [...originalIds] } } } },
              },
            ]
          : []),
      ],
    },
    include: { state: true, task: true },
    orderBy: { number: 'desc' },
  });
  const versions = stored.map((v) => ({ ...v, hash: snapshot(readContent(v)).partHashes }));
  return {
    byId: new Map(versions.map((v) => [v.id, v])),
    // The newest one. A draft, a return or an open review leaves the accepted version in use.
    inUse: new Map(
      versions
        .toReversed()
        .filter((v) => inUseStates.includes(v.state?.state ?? ''))
        .map((v) => [v.taskId, v]),
    ),
    tasks: new Map(versions.map((v) => [v.taskId, v.task])),
  };
}

/** The trials of every experiment that has ended, by their id. */
async function readScoredTrials(db: Db, rows: Rows, { official, numberOf }: Scoring) {
  const trials = new Map<string, ComparedTrial>();
  const gradedFirstTry = new Set<string>();
  const ended = rows.filter(({ experiment }) => endedStates.includes(experiment.state));
  for (const id of new Set(ended.map((r) => r.experimentId))) {
    await readTrials(db, id, numberOf(id), official?.get(id)?.cutoff ?? true, undefined, {
      byId: trials,
      gradedFirstTry,
    });
  }
  return { trials, gradedFirstTry };
}

function roleOf(configVersionId: string, plan: Plan, comparedIds?: Set<string>) {
  const pair =
    comparedIds &&
    plan.comparisons?.find(
      (p) => comparedIds.has(p.referenceId) && comparedIds.has(p.configVersionId),
    );
  const reference = pair?.referenceId ?? plan.baselineId;
  const role: 'compared' | 'reference' | 'baseline' =
    configVersionId !== reference ? 'compared' : pair ? 'reference' : 'baseline';
  return { reference, role };
}
