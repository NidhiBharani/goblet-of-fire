import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';

// Reported cost wins. Otherwise use the agreed plan price, then the version
// pinned to the trial or chat, or in force at the time of a platform call.
function charge(model?: Prisma.Sql) {
  const price = model ? Prisma.sql`e.plan->'prices'->(${model}::text)` : Prisma.sql`NULL::jsonb`;
  return Prisma.sql`COALESCE(m."costUsd",(
    m."inputTokens" * COALESCE((${price}->>'inputUsdPerMillion')::numeric,price."inputPricePerMillion") +
    m."outputTokens" * COALESCE((${price}->>'outputUsdPerMillion')::numeric,price."outputPricePerMillion")
    )/1000000)`;
}

export const totalCost = Prisma.sql`CASE WHEN COUNT(usd) = COUNT(*) THEN COALESCE(SUM(usd), 0)::float8 END`;

// A replay reserves replies together. Charge each call when it runs, falling
// back to the reservation only for historical events with no timestamp.
export const chatCalls = Prisma.sql`
  SELECT c."projectId", c."deploymentId", m."replyId", m.position, m.purpose,
         COALESCE((
           SELECT (trace.event->>'time')::timestamptz FROM "ChatTraceEvent" trace
           WHERE trace."replyId"=m."replyId" AND trace.position=m.position
         ),r."createdAt") AS "createdAt",
         m."inputTokens" AS i, m."outputTokens" AS o, ${charge()} AS usd
  FROM "ChatModelCall" m JOIN "ChatReply" r ON r.id=m."replyId"
  JOIN "ChatSession" s ON s.id=r."sessionId" JOIN "Chat" c ON c.id=s."chatId"
  LEFT JOIN "ModelEntryVersion" price ON price.id=(c.config->>'familyId')::uuid
  WHERE m.ending<>'refused_over_budget'`;

export const trialCalls = Prisma.sql`
  SELECT t."projectId", r."experimentId" AS experiment, t.id AS "trialId", t."crossCheckId", t."runId",
         a.id AS attempt, a.number, a."startedAt", m.position, m.purpose, m.ending,
         m."inputTokens" AS i, m."outputTokens" AS o, ${charge(Prisma.sql`v."modelEntryId"`)} AS usd
  FROM "ModelCall" m JOIN "Attempt" a ON a.id=m."attemptId"
  JOIN "Trial" t ON t.id=a."trialId" JOIN "ConfigVersion" v ON v.id=t."configVersionId"
  LEFT JOIN "ModelEntryVersion" price ON price.id=t."modelEntryVersionId"
  LEFT JOIN "Run" r ON r.id=t."runId" LEFT JOIN "Experiment" e ON e.id=r."experimentId"`;

export const platformCalls = Prisma.sql`
  SELECT m.id, m."projectId", r."experimentId" AS experiment, m."trialId", m."workId", m."createdAt",
         m.purpose, m.ending, m."inputTokens" AS i, m."outputTokens" AS o,
         ${charge(Prisma.sql`m."modelEntryId"`)} AS usd
  FROM "PlatformModelCall" m LEFT JOIN "Trial" t ON t.id=m."trialId"
  LEFT JOIN "Run" r ON r.id=t."runId" LEFT JOIN "Experiment" e ON e.id=r."experimentId"
  LEFT JOIN LATERAL (
    SELECT "inputPricePerMillion","outputPricePerMillion" FROM "ModelEntryVersion" v
    WHERE v."modelEntryId"=m."modelEntryId" AND v."createdAt"<=m."createdAt"
    ORDER BY v.number DESC LIMIT 1
  ) price ON m."costUsd" IS NULL`;

export async function platformCost(db: Prisma.TransactionClient, filter: Prisma.Sql) {
  const rows = await db.$queryRaw`
    SELECT COUNT(*)::int AS calls, ${totalCost} AS usd FROM (${platformCalls}) calls
    WHERE ending <> 'refused_over_budget' AND ${filter}`;
  return z.tuple([z.object({ calls: z.number(), usd: z.number().nullable() })]).parse(rows)[0];
}
