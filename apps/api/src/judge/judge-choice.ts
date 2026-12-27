import type { Judge, Estimate } from './judge.schema.js';
export type { Judge } from './judge.schema.js';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { assignment } from '../models/assignments.controller.js';
import { sameRealModel } from '../models/versions.js';

type Db = Prisma.TransactionClient;
export const currentJudge = (db: Db) => assignment(db, 'judge');
export const currentAiReviewer = async (db: Db) =>
  (await assignment(db, 'ai_reviewer')) ?? currentJudge(db);

export async function judgeChoice(db: Db, selected?: string | null) {
  const id = selected ?? (await currentJudge(db))?.modelEntryId;
  if (!id) return null;
  const entry = await db.modelEntry.findUnique({
    where: { id },
    include: { currentVersion: true },
  });
  if (!entry?.currentVersion || entry.state !== 'approved') return null;
  const last = await db.judgeCalibration.findFirst({
    where: { modelEntryId: id, state: { in: ['eligible', 'ineligible'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const { realModel, family, inputPricePerMillion, outputPricePerMillion } = entry.currentVersion;
  const eligible = !!(
    last?.state === 'eligible' &&
    realModel &&
    last.realModel &&
    sameRealModel(realModel, last.realModel)
  );
  return {
    modelEntryId: id,
    name: entry.name,
    realModel,
    family,
    eligible,
    inputPrice: inputPricePerMillion?.toNumber() ?? null,
    outputPrice: outputPricePerMillion?.toNumber() ?? null,
  };
}

export function requireJudge(choice: Judge | null, trial = true) {
  if (!choice || (trial && !choice.eligible))
    throw new ConflictException(
      trial ? 'A rubric needs an eligible, calibrated judge.' : 'Choose an approved judge.',
    );
  return choice;
}

export function judgingCost(judge: Judge | null, calls: number): Estimate {
  const inputTokens = 1000 * calls,
    outputTokens = 500 * calls;
  const costUsd = !calls
    ? 0
    : judge?.inputPrice == null || judge.outputPrice === null
      ? null
      : (inputTokens * judge.inputPrice + outputTokens * judge.outputPrice) / 1_000_000;
  return { calls, inputTokens, outputTokens, costUsd, modelEntryId: judge?.modelEntryId ?? null };
}

/** The assignment id is the version of the platform's choice of judge. */
export function judgeAssignments(db: Db) {
  return db.modelAssignment.findMany({
    where: { job: 'judge' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { modelEntry: { select: { name: true } } },
  });
}
