import { recordActivity } from '../platform/activity.js';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { Emails } from '../email/emails.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Budget } from './options.schema.js';
import type { SpendingCap } from './plan.js';
import { pauseExperiment, resumeExperiment } from './run-state.js';

type Db = Prisma.TransactionClient;
const purposes = [
  'agent',
  'retries',
  'judge',
  'calibration',
  'rubric_test',
  'ai_review',
  'failure_suggestion',
  'cross_check',
  'pilot_run',
  'model_test',
  'web_draft',
  'chat',
  'api_call',
];
const totals = z.array(
  z.object({ purpose: z.string(), usd: z.instanceof(Prisma.Decimal), unknown: z.number() }),
);
const latest = (db: Db, projectId: string) =>
  db.projectBudget.findFirst({
    where: { projectId },
    orderBy: [{ savedAt: 'desc' }, { id: 'desc' }],
  });

/** Count known dollars exactly, and report unpriced calls separately. A retry is an earlier attempt. */
export async function budget(db: Db, projectId: string): Promise<Budget> {
  const month = new Date().toISOString().slice(0, 7);
  const from = new Date(month + '-01T00:00:00Z');
  const until = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const amount = (await latest(db, projectId))?.amountUsd;
  const rows = totals.parse(
    await db.$queryRaw`
    WITH costs AS (
      SELECT purpose, SUM(usd) AS usd, COUNT(*)-COUNT(usd) AS unknown
      FROM (${projectCharges(projectId)}) live
      WHERE at >= ${from} AND at < ${until} GROUP BY purpose
      UNION ALL
      SELECT purpose, usd, unknown FROM "DeletedSpend" WHERE "projectId"=${projectId}::uuid AND month=${month}
    )
    SELECT purpose,COALESCE(SUM(usd),0)::numeric AS usd,SUM(unknown)::int AS unknown FROM costs GROUP BY purpose ORDER BY purpose`,
  );
  const spent = rows.reduce((sum, r) => sum.plus(r.usd), new Prisma.Decimal(0));
  const byPurpose = [...new Set([...purposes, ...rows.map((r) => r.purpose)])].map((purpose) => {
    const row = rows.find((r) => r.purpose === purpose);
    return { purpose, spentUsd: row?.usd.toNumber() ?? 0, unknownPriceCalls: row?.unknown ?? 0 };
  });
  return {
    month,
    amountUsd: amount?.toNumber() ?? null,
    spentUsd: spent.toNumber(),
    unknownPriceCalls: rows.reduce((n, r) => n + r.unknown, 0),
    leftUsd: amount ? Math.max(0, amount.minus(spent).toNumber()) : null,
    alertAtUsd: amount?.times(0.8).toNumber() ?? null,
    byPurpose,
  };
}

export async function exhausted(db: Db, projectId: string) {
  if (!(await latest(db, projectId))?.amountUsd) return false;
  return (await budget(db, projectId)).leftUsd === 0;
}
export const budgetMessage = 'The monthly project budget is exhausted.';
export async function admitSpend(db: Db, projectId: string) {
  if (await exhausted(db, projectId))
    throw new ConflictException({ code: 'project_budget', message: budgetMessage });
}
export async function checkCap(
  db: Db,
  projectId: string,
  cap: SpendingCap | null,
  spent = new Prisma.Decimal(0),
) {
  if (cap?.unit !== 'usd') return;
  const { leftUsd } = await budget(db, projectId);
  if (leftUsd !== null && spent.plus(leftUsd).lt(cap.amount))
    throw new ConflictException('The spending cap exceeds the remaining project budget.');
}

/** A budget change and the periodic dispatcher both reconcile pauses, including at UTC rollover. */
export async function enforceBudget(tx: Db, projectId: string) {
  const current = await budget(tx, projectId);
  const { month, spentUsd, alertAtUsd, leftUsd } = current;
  if (alertAtUsd !== null && spentUsd >= alertAtUsd) {
    const { count } = await tx.budgetAlert.createMany({
      data: [{ projectId, month }],
      skipDuplicates: true,
    });
    if (count) {
      const project = await tx.project.findUniqueOrThrow({ where: { id: projectId } });
      await Emails.admins(tx, {
        kind: 'budget_alert',
        projectId,
        text: `${project.name} has used at least 80% of its project budget for ${month} (UTC).`,
      });
    }
  }
  const experiments = await tx.experiment.findMany({
    where: {
      projectId,
      ...(leftUsd === 0
        ? { state: 'running' as const }
        : { state: 'paused' as const, pauseReason: 'project_budget' as const }),
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  for (const { id } of experiments) {
    if (leftUsd === 0) await pauseExperiment(tx, id, { reason: 'project_budget' });
    else await resumeExperiment(tx, id, { ifPausedFor: 'project_budget' });
  }
  return current;
}
export async function setBudget(
  tx: Db,
  projectId: string,
  savedBy: string,
  amountUsd: number | null,
) {
  if (!(await tx.project.findUnique({ where: { id: projectId } }))) throw new NotFoundException();
  await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId}::uuid FOR NO KEY UPDATE`;
  await tx.projectBudget.create({ data: { projectId, savedBy, amountUsd, savedAt: new Date() } });
  await recordActivity(tx, {
    accountId: savedBy,
    action: 'setting_changed',
    targetKind: 'project',
    targetId: projectId,
    targetName: 'Project budget',
    projectId,
  });
  return enforceBudget(tx, projectId);
}

// Preserve the price in effect at the call. A later registry edit must not
// reprice earlier work. Trial and chat versions are pinned before the call.
// A join lets PostgreSQL push the month filter down to unrelated trace events.
// Look up only the call by its primary key: a tool event can contain a NUL (ADR-0009).
function projectCharges(projectId: string) {
  return Prisma.sql`
 SELECT t.id AS trial, COALESCE((
   SELECT (trace.event->>'time')::timestamptz FROM "TraceEvent" trace
   WHERE trace."attemptId"=m."attemptId" AND trace.position=m.position
 ),a."startedAt") AS at,
 CASE WHEN m.purpose='pilot' THEN 'pilot_run'
 WHEN m.purpose <> 'agent' THEN m.purpose::text
 WHEN EXISTS(SELECT 1 FROM "Attempt" newer WHERE newer."trialId"=t.id AND newer.number>a.number) THEN 'retries'
 WHEN t."crossCheckId" IS NOT NULL THEN 'cross_check'
 WHEN t."runId" IS NULL THEN 'pilot_run' ELSE 'agent' END AS purpose,
 COALESCE(m."costUsd",(
 m."inputTokens" * COALESCE((e.plan->'prices'->(v."modelEntryId"::text)->>'inputUsdPerMillion')::numeric,price."inputPricePerMillion")+
 m."outputTokens" * COALESCE((e.plan->'prices'->(v."modelEntryId"::text)->>'outputUsdPerMillion')::numeric,price."outputPricePerMillion")
 )/1000000) AS usd
 FROM "ModelCall" m JOIN "Attempt" a ON a.id=m."attemptId"
 JOIN "Trial" t ON t.id=a."trialId" JOIN "ConfigVersion" v ON v.id=t."configVersionId"
 LEFT JOIN "ModelEntryVersion" price ON price.id=t."modelEntryVersionId"
 LEFT JOIN "Run" r ON r.id=t."runId" LEFT JOIN "Experiment" e ON e.id=r."experimentId"
 WHERE t."projectId"=${projectId}::uuid AND m.ending<>'refused_over_budget'
 UNION ALL
 SELECT m."trialId",m."createdAt",CASE WHEN m.purpose='pilot' THEN 'pilot_run' ELSE m.purpose::text END,
 COALESCE(m."costUsd",(
 m."inputTokens" * COALESCE((e.plan->'prices'->(m."modelEntryId"::text)->>'inputUsdPerMillion')::numeric,price."inputPricePerMillion")+
 m."outputTokens" * COALESCE((e.plan->'prices'->(m."modelEntryId"::text)->>'outputUsdPerMillion')::numeric,price."outputPricePerMillion")
 )/1000000)
 FROM "PlatformModelCall" m LEFT JOIN "ScoreVersion" s ON m.purpose='judge' AND s.id=m."workId"
 LEFT JOIN "Experiment" e ON e.id=s."experimentId"
 LEFT JOIN LATERAL (SELECT * FROM "ModelEntryVersion" v WHERE v."modelEntryId"=m."modelEntryId"
 AND v."createdAt"<=m."createdAt" ORDER BY v.number DESC LIMIT 1) price ON true
 WHERE m."projectId"=${projectId}::uuid AND m.ending<>'refused_over_budget'
 UNION ALL
 SELECT NULL::uuid,COALESCE((
   SELECT (trace.event->>'time')::timestamptz FROM "ChatTraceEvent" trace
   WHERE trace."replyId"=m."replyId" AND trace.position=m.position
 ),r."createdAt"),CASE WHEN m.purpose='api' THEN 'api_call' ELSE m.purpose END,
 COALESCE(m."costUsd",(m."inputTokens"*price."inputPricePerMillion"+m."outputTokens"*price."outputPricePerMillion")/1000000)
 FROM "ChatModelCall" m JOIN "ChatReply" r ON r.id=m."replyId" JOIN "ChatSession" s ON s.id=r."sessionId" JOIN "Chat" c ON c.id=s."chatId"
 LEFT JOIN "ModelEntryVersion" price ON price.id=(c.config->>'familyId')::uuid
 WHERE c."projectId"=${projectId}::uuid AND m.ending<>'refused_over_budget'`;
}

// Only monthly sums survive deletion. No content or trial identifier is retained.
export async function retainSpend(tx: Db, projectId: string, ids: string[]) {
  if (!ids.length) return;
  await tx.$executeRaw`
 INSERT INTO "DeletedSpend" ("projectId",month,purpose,usd,unknown)
 SELECT ${projectId}::uuid,to_char(at AT TIME ZONE 'UTC','YYYY-MM'),purpose,COALESCE(sum(usd),0),count(*)-count(usd)
 FROM (${projectCharges(projectId)}) charges WHERE trial=ANY(${ids}::uuid[]) GROUP BY 2,3
 ON CONFLICT ("projectId",month,purpose) DO UPDATE SET
 usd="DeletedSpend".usd+excluded.usd, unknown="DeletedSpend".unknown+excluded.unknown`;
}
