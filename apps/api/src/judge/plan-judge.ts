import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from '../experiments/plan.js';
import { judgeChoice, type Judge } from './judge-choice.js';
import { sameRealModel } from '../models/versions.js';

export async function overlap(db: Prisma.TransactionClient, plan: Plan, judge: Judge | null) {
  if (!judge) return [];
  const configs = await db.configVersion.findMany({
    where: {
      id: {
        in: [
          ...(plan.baselineId ? [plan.baselineId] : []),
          ...plan.compared.map((c) => c.configVersionId),
        ],
      },
    },
    select: { modelEntry: { include: { currentVersion: true } } },
  });
  const shared = configs.some(
    ({ modelEntry: m }) =>
      m.id === judge.modelEntryId ||
      (judge.family && m.currentVersion?.family === judge.family) ||
      (judge.realModel && sameRealModel(m.currentVersion?.realModel ?? null, judge.realModel)),
  );
  return shared
    ? ['The judge is a model under comparison or shares its family. It may favour its own family.']
    : [];
}

export async function planJudge(db: Prisma.TransactionClient, plan: Plan) {
  const tasks = await db.taskVersion.findMany({
    where: { id: { in: plan.tasks.map((t) => t.taskVersionId) } },
    select: {
      criteria: true,
      passMark: true,
      steps: {
        orderBy: { position: 'asc' },
        select: { criteria: true, passMark: true, stopOnFailure: true },
      },
    },
  });
  const rubrics = tasks
    .flatMap((t) => [t, ...t.steps])
    .filter((t) => Array.isArray(t.criteria) && t.criteria.length);
  const required = !plan.oracle && (!!rubrics.length || !!plan.analysis.judgeModelEntryId);
  const oracleConflict = !plan.oracle
    ? null
    : plan.analysis.judgeModelEntryId
      ? 'Choose either the external Oracle or an API Judge for this experiment.'
      : tasks.some((t) =>
            t.steps
              .slice(0, -1)
              .some((s) => s.stopOnFailure && Array.isArray(s.criteria) && s.criteria.length),
          )
        ? 'An intermediate rubric that stops the trial needs a synchronous Judge. Remove that stop to collect external marks after execution.'
        : null;
  const judge = required ? await judgeChoice(db, plan.analysis.judgeModelEntryId) : null;
  const limitations = await overlap(db, plan, judge);
  if (rubrics.some((t) => (plan.analysis.rubricPassMark ?? t.passMark) < 80))
    limitations.push('The rubric pass mark is below the default of 80%.');
  if (plan.oracle && rubrics.length)
    limitations.push(
      'An external Oracle supplies marks after execution. Goblet verifies evidence and calculates scores. External model identity, calibration and spend are unverified.',
    );
  return { required, judge, limitations, oracleConflict };
}
