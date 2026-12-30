import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma, ScoreVersion } from '../generated/prisma/client.js';
import { planSchema, type Plan } from '../experiments/plan.js';
import { readContent, snapshot } from '../tasks/versions.js';
import { labels, unfinished } from '../reviews/labels.js';
import { judgingCost, requireJudge } from './judge-choice.js';
import { rubrics, needsFiles as requiresFiles } from './assessments.js';
import { planJudge } from './plan-judge.js';
import type { TrialScoring } from '../trials/failures.schema.js';
import { changesSchema, excludedSchema, type Rescore } from './judge.schema.js';
import type { Tx } from '../database/database.js';

export function officialScore(db: Tx, experimentId: string) {
  return db.scoreVersion.findFirst({ where: { experimentId, official: true } });
}

// Unversioned pages follow live diagnoses. Comparison links use the same cutoffs as exports.
export async function trialScoring(db: Tx, experimentId: string, q: TrialScoring) {
  const number = q.scoreVersion ?? (q.scoring === 'recorded' ? 1 : undefined);
  if (number === undefined)
    return { version: await officialScore(db, experimentId), cutoff: false };
  const version = await db.scoreVersion.findFirst({
    where: { experimentId, number, state: 'completed' },
  });
  if (!version && number !== 1) throw new NotFoundException();
  const revision =
    q.scoring === 'recorded'
      ? undefined
      : (await latestRevisions(db, [experimentId])).get(experimentId + ':' + String(number));
  return {
    version,
    cutoff: revision?.cutoff ?? (number === 1 ? true : (version?.scoredAt ?? true)),
  };
}

/** Keep the original task version as the key for matching runs, including after an edit. */
export async function scoringTasks(
  db: Tx,
  plan: Plan,
  version: Pick<ScoreVersion, 'changes' | 'excluded'>,
) {
  const changes = changesSchema.parse(version.changes);
  const excluded = excludedSchema.parse(version.excluded);
  const originals = await db.taskVersion.findMany({
    where: { id: { in: plan.tasks.map((t) => t.taskVersionId) } },
  });
  const ids = [...changes, ...excluded].map((c) => c.taskId);
  if (new Set(ids).size !== ids.length || ids.some((id) => !originals.some((t) => t.taskId === id)))
    throw new BadRequestException('Choose each task of the experiment at most once.');
  const replacements = await db.taskVersion.findMany({
    where: { id: { in: changes.map((c) => c.versionId) }, taskId: { in: ids } },
  });
  const tasks = new Map<string, (typeof originals)[number]>();
  for (const original of originals) {
    if (excluded.some((e) => e.taskId === original.taskId)) continue;
    const edit = changes.find((c) => c.taskId === original.taskId);
    const selected = edit
      ? replacements.find((t) => t.id === edit.versionId && t.taskId === original.taskId)
      : original;
    if (!selected) throw new BadRequestException('Choose a version of the same task.');
    if (
      edit &&
      snapshot(readContent(selected)).partHashes.question !==
        snapshot(readContent(original)).partHashes.question
    )
      throw new ConflictException('The question changed. This task needs a rerun.');
    tasks.set(original.id, selected);
  }
  if (!tasks.size) throw new BadRequestException('Keep at least one task to compare.');
  return tasks;
}

/** Only a validated version released for use can replace a locked grader. */
export async function requireReleased(db: Tx, changes: unknown) {
  const ids = changesSchema.parse(changes).map((c) => c.versionId);
  const reviews = await labels(db, ids);
  if (reviews.length !== ids.length || reviews.some((r) => unfinished(r.review)))
    throw new ConflictException(
      'Validate the task version and finish its review before rescoring.',
    );
}

export async function prepare(db: Tx, projectId: string, experimentId: string, input: Rescore) {
  const experiment = await db.experiment.findFirst({
    where: { id: experimentId, projectId },
    select: { plan: true, state: true, results: { select: { experimentId: true } } },
  });
  if (!experiment) throw new NotFoundException();
  if (!experiment.results || !['completed', 'cancelled'].includes(experiment.state))
    throw new ConflictException('Wait for the original results.');
  const plan = planSchema.parse(experiment.plan);
  const selected = await scoringTasks(db, plan, input);
  await requireReleased(db, input.changes);
  const needsFiles = Array.from(selected)
    .filter(([, version]) => {
      // Only the first step and the task assessment are unconditional. The grader
      // checks later steps if the revised path reaches them.
      const content = readContent(version);
      const first = content.steps[0];
      return requiresFiles(content, true) || (first && requiresFiles(first, true));
    })
    .map(([id]) => id);
  const missing = await db.trial.findFirst({
    where: {
      run: { experimentId },
      state: { not: 'cancelled' },
      taskVersionId: { in: needsFiles },
      leftOut: { array_contains: [{ what: 'changed_files' }] },
    },
    select: { leftOut: true },
  });
  if (missing)
    throw new ConflictException(
      'Changed files were left out by retainedFiles: ' +
        (z
          .array(z.object({ what: z.string(), value: z.string() }))
          .parse(missing.leftOut)
          .find((o) => o.what === 'changed_files')?.value ?? 'unknown') +
        '. Rerun the task.',
    );
  plan.tasks = plan.tasks.flatMap((t) => {
    const version = selected.get(t.taskVersionId);
    return version ? [{ ...t, taskVersionId: version.id }] : [];
  });
  plan.analysis.judgeModelEntryId =
    input.judgeModelEntryId ??
    (Array.from(selected.values()).some((t) => rubrics(readContent(t)).length)
      ? plan.analysis.judgeModelEntryId
      : null);
  // This path is the explicit API Judge rescore, even when the first version used MCP.
  delete plan.oracle;
  const { judge, required, limitations } = await planJudge(db, plan);
  if (required) requireJudge(judge);
  const counts = new Map(Array.from(selected, ([id, v]) => [id, rubrics(readContent(v)).length]));
  const trials = await db.trial.groupBy({
    by: ['taskVersionId'],
    where: { run: { experimentId }, taskVersionId: { in: [...selected.keys()] }, state: 'graded' },
    _count: true,
  });
  const calls = trials.reduce((n, t) => n + t._count * (counts.get(t.taskVersionId) ?? 0), 0);
  return { judge, limitations, estimate: judgingCost(judge, calls) };
}

export const storedResults = z.object({
  awaitingDiagnosis: z.number(),
  countedAsFailures: z.unknown(),
  leftOut: z.unknown(),
});

/** Read the same official figures for lists and run history, in a single query per page. */
export async function officialFigures(db: Tx, ids: string[]) {
  const versions = await db.scoreVersion.findMany({
    where: { experimentId: { in: ids }, official: true, number: { gt: 1 } },
    select: { experimentId: true, results: true, excluded: true, number: true, scoredAt: true },
  });
  const excluded = versions.flatMap((v) => excludedSchema.parse(v.excluded).map((e) => e.taskId));
  const tasks = excluded.length
    ? await db.taskVersion.findMany({
        where: { taskId: { in: excluded } },
        select: { id: true, taskId: true },
      })
    : [];
  const revisions = await latestRevisions(db, ids);
  for (const experimentId of new Set(ids)) {
    if (
      !versions.some((v) => v.experimentId === experimentId) &&
      revisions.has(experimentId + ':1')
    )
      versions.push({ experimentId, results: null, excluded: [], number: 1, scoredAt: null });
  }
  return new Map(
    versions.map((v) => {
      const revision = revisions.get(v.experimentId + ':' + String(v.number));
      const omit = new Set(excludedSchema.parse(v.excluded).map((e) => e.taskId));
      return [
        v.experimentId,
        {
          number: v.number,
          results: storedResults.parse(revision?.results ?? v.results),
          recorded: v.results ? storedResults.parse(v.results) : null,
          revised: !!revision,
          cutoff: revision?.cutoff ?? v.scoredAt ?? true,
          excluded: new Set(tasks.filter((t) => omit.has(t.taskId)).map((t) => t.id)),
        },
      ];
    }),
  );
}

// A revision includes diagnoses through the diagnosis time, not the later worker finish time.
export async function latestRevisions(db: Tx, ids: string[]) {
  const revisions = await db.revisedResults.findMany({
    where: { experimentId: { in: ids } },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    distinct: ['experimentId', 'scoreNumber'],
  });
  const diagnoses = await db.diagnosis.findMany({
    where: { id: { in: revisions.map((r) => r.diagnosisId) } },
    select: { id: true, at: true },
  });
  const dates = new Map(diagnoses.map((d) => [d.id, d.at]));
  return new Map(
    revisions.map((r) => [
      r.experimentId + ':' + String(r.scoreNumber),
      { results: r.results, cutoff: dates.get(r.diagnosisId) },
    ]),
  );
}

/** Call under the lock on the experiment, so no two get the same number. The first is the original. */
export async function addScoreVersion(
  tx: Tx,
  data: Omit<Prisma.ScoreVersionUncheckedCreateInput, 'number' | 'state'>,
) {
  const last = await tx.scoreVersion.aggregate({
    where: { experimentId: data.experimentId },
    _max: { number: true },
  });
  return tx.scoreVersion.create({
    data: { ...data, number: (last._max.number ?? 1) + 1, state: 'waiting' },
    select: { id: true, number: true, state: true },
  });
}
