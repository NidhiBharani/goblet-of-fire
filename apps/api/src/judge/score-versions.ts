import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma, ScoreVersion } from '../generated/prisma/client.js';
import { planSchema, type Plan } from '../experiments/plan.js';
import { readContent, snapshot } from '../tasks/versions.js';
import { judgingCost, requireJudge } from './judge-choice.js';
import { planJudge } from './plan-judge.js';
import { changesSchema, excludedSchema, type Rescore } from './judge.schema.js';

type Db = Prisma.TransactionClient;

export function officialScore(db: Db, experimentId: string) {
  return db.scoreVersion.findFirst({ where: { experimentId, official: true } });
}

/** Keep the original task version as the key for matching runs, including after an edit. */
export async function scoringTasks(
  db: Db,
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

export async function prepare(db: Db, projectId: string, experimentId: string, input: Rescore) {
  const experiment = await db.experiment.findFirst({
    where: { id: experimentId, projectId },
    select: { plan: true, state: true, results: { select: { experimentId: true } } },
  });
  if (!experiment) throw new NotFoundException();
  if (!experiment.results || !['completed', 'cancelled'].includes(experiment.state))
    throw new ConflictException('Wait for the original results.');
  const plan = planSchema.parse(experiment.plan);
  const selected = await scoringTasks(db, plan, input);
  plan.tasks = plan.tasks.flatMap((t) => {
    const version = selected.get(t.taskVersionId);
    return version ? [{ ...t, taskVersionId: version.id }] : [];
  });
  plan.analysis.judgeModelEntryId =
    input.judgeModelEntryId ??
    (Array.from(selected.values()).some((t) => readContent(t).criteria.length)
      ? plan.analysis.judgeModelEntryId
      : null);
  const { judge, required, limitations } = await planJudge(db, plan);
  if (required) requireJudge(judge);
  const rubricTasks = Array.from(selected)
    .filter(([, v]) => readContent(v).criteria.length)
    .map(([id]) => id);
  const calls = rubricTasks.length
    ? await db.trial.count({
        where: { run: { experimentId }, taskVersionId: { in: rubricTasks }, state: 'graded' },
      })
    : 0;
  return { judge, limitations, estimate: judgingCost(judge, calls) };
}

export const storedResults = z.object({
  awaitingDiagnosis: z.number(),
  countedAsFailures: z.unknown(),
  leftOut: z.unknown(),
});
