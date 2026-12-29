import { contentHash } from '../content-hash.js';
import type { Prisma } from '../generated/prisma/client.js';
import { suggestionSchema, type Suggestion } from './failures.schema.js';

const evidence = {
  taskVersion: { select: { taskId: true } },
  labels: {
    where: { source: { in: ['rule', 'person'] } },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    select: { category: true, source: true },
  },
  scores: { select: { number: true, reason: true, ending: true } },
} satisfies Prisma.TrialSelect;
type Evidence = Prisma.TrialGetPayload<{ select: typeof evidence }>;
function category(row: Evidence) {
  const value = (row.labels.find((l) => l.source === 'person') ?? row.labels[0])?.category;
  return value === 'unknown' ? undefined : value;
}
function checkError(row: Evidence, number: number) {
  return row.scores.find((s) => s.number === number && s.ending === 'failed_awaiting_diagnosis')
    ?.reason;
}

export async function suggestions(
  db: Prisma.TransactionClient,
  projectId: string,
  trialId: string,
  scoreNumber: number,
  diagnosed: boolean,
) {
  const history = await db.suggestionResponse.findMany({
    where: { trialId },
    orderBy: { at: 'desc' },
  });
  const saved = history.map((h) => suggestionSchema.parse(h.evidence));
  if (diagnosed) return saved;
  const target = await db.trial.findUniqueOrThrow({
    where: { id: trialId, projectId },
    select: evidence,
  });
  const kind = category(target),
    error = checkError(target, scoreNumber);
  const sources = await db.trial.findMany({
    where: {
      projectId,
      id: { not: trialId },
      diagnoses: { some: {} },
      OR: [
        { taskVersion: { taskId: target.taskVersion.taskId } },
        ...(kind ? [{ labels: { some: { category: kind } } }] : []),
        ...(error ? [{ scores: { some: { reason: error } } }] : []),
      ],
    },
    select: { ...evidence, id: true, diagnoses: { take: 1, orderBy: { number: 'desc' } } },
  });
  const people = await db.account.findMany({
    where: { id: { in: sources.flatMap((s) => s.diagnoses.map((d) => d.byId)) } },
    select: { id: true, name: true },
  });
  const names = new Map(people.map((p) => [p.id, p.name]));
  const offered = new Map<string, Suggestion>();
  for (const row of sources) {
    const d = row.diagnoses[0];
    if (!d) continue;
    if (
      row.taskVersion.taskId !== target.taskVersion.taskId &&
      (!kind || category(row) !== kind) &&
      (!error ||
        !row.scores.some((s) => s.reason === error && s.ending === 'failed_awaiting_diagnosis'))
    )
      continue;
    // Identical advice stays rejected even if another diagnosis repeats it.
    const id = contentHash({ trialId, cause: d.cause, fix: d.note });
    if (saved.some((s) => s.id === id)) continue;
    const suggestion: Suggestion = offered.get(id) ?? {
      id,
      cause: suggestionSchema.shape.cause.parse(d.cause),
      fix: d.note,
      basedOn: [],
      state: 'offered',
    };
    suggestion.basedOn.push({
      trialId: row.id,
      note: d.note,
      by: d.source === 'oracle' ? 'Oracle' : (names.get(d.byId) ?? d.byId),
      at: d.at.toISOString(),
    });
    offered.set(id, suggestion);
  }
  return [...offered.values(), ...saved];
}
