import type { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { unfinished } from '../trials/unfinished.js';
import type { TaskValidationAnswer } from './task.schema.js';

/** Read the evidence from completed grades. Revalidation never erases a passing pilot. */
export async function memoryCheck(
  db: Database,
  taskVersionId: string,
): Promise<TaskValidationAnswer['checks'][number]> {
  const where = {
    taskVersionId,
    pilot: true,
    terms: { path: ['memoryPilot'], equals: true },
  } satisfies Prisma.TrialWhereInput;
  const [pilots, unfinishedTrials] = await Promise.all([
    db.trial.findMany({
      where,
      select: { id: true, scores: { where: { number: 1 }, select: { ending: true } } },
      orderBy: [{ createdAt: 'asc' }, { index: 'asc' }],
    }),
    db.trial.count({ where: { AND: [where, unfinished] } }),
  ]);
  const passed = pilots.filter((t) => t.scores[0]?.ending === 'passed').length;
  const graded = pilots.filter((t) =>
    ['passed', 'failed_wrong_result'].includes(t.scores[0]?.ending ?? ''),
  ).length;
  const detail =
    String(passed) + ' of ' + String(pilots.length) + ' pilot trials passed with memory off.';
  return {
    name: 'memory_required',
    grade: null,
    trialIds: pilots.map((t) => t.id),
    unfinishedTrials,
    outcome: passed ? 'warning' : graded && graded === pilots.length ? 'passed' : 'not_run',
    detail: passed
      ? detail + ' This task does not test memory.'
      : graded && graded === pilots.length
        ? detail
        : unfinishedTrials
          ? `${String(pilots.length - unfinishedTrials)} of ${String(pilots.length)} pilot trials finished.`
          : 'No conclusive pilot results yet.',
  };
}
