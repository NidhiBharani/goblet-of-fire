import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';

// Reported cost wins. Otherwise use the agreed plan price, then the version
// pinned to the trial or chat, or in force at the time of a platform call.
function charge(price = Prisma.sql`NULL::jsonb`) {
  const input = Prisma.sql`COALESCE((${price}->>'inputUsdPerMillion')::numeric,price."inputPricePerMillion")`;
  // A manual price without a cache tier applies to every input token.
  const cached = Prisma.sql`COALESCE((${price}->>'cachedInputUsdPerMillion')::numeric,
    (${price}->>'inputUsdPerMillion')::numeric,price."cachedInputPricePerMillion",price."inputPricePerMillion")`;
  return Prisma.sql`COALESCE(m."costUsd",(
    (m."inputTokens" - COALESCE(m."cachedInputTokens",0)) * ${input} +
    COALESCE(m."cachedInputTokens",0) * ${cached} +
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

// Keep the manual precedence in priceFor. The fallback join uses the exact trial pin.
const pinned = Prisma.sql`e.plan->'prices'->(v."modelEntryVersionId"::text)`;
const shared = Prisma.sql`e.plan->'prices'->(v."modelEntryId"::text)`;
const trialPrice = Prisma.sql`COALESCE(
  CASE WHEN ${pinned}->>'catalog' IS NULL THEN ${pinned} END,
  CASE WHEN v."modelEntryVersionId" IS NULL OR ${shared}->>'catalog' IS NULL THEN ${shared} END,
  ${pinned}
)`;

export const trialCalls = Prisma.sql`
  SELECT t."projectId", r."experimentId" AS experiment, t.id AS "trialId", t."crossCheckId", t."runId",
         a.id AS attempt, a.number, a."startedAt", m.position, m.purpose, m.ending,
         m."inputTokens" AS i, m."outputTokens" AS o, m."cachedInputTokens" AS cached, t."modelEntryVersionId", ${charge(trialPrice)} AS usd
  FROM "ModelCall" m JOIN "Attempt" a ON a.id=m."attemptId"
  JOIN "Trial" t ON t.id=a."trialId" JOIN "ConfigVersion" v ON v.id=t."configVersionId"
  LEFT JOIN "ModelEntryVersion" price ON price.id=t."modelEntryVersionId"
  LEFT JOIN "Run" r ON r.id=t."runId"
  LEFT JOIN "Experiment" e ON e.id=COALESCE(r."experimentId", (
    SELECT source."experimentId" FROM "CrossCheck" c
    JOIN "Trial" original ON original.id=c."trialId" JOIN "Run" source ON source.id=original."runId"
    WHERE c.id=t."crossCheckId"
  ))`;

export const platformCalls = Prisma.sql`
  SELECT m.id, m."projectId", r."experimentId" AS experiment, m."trialId", m."workId", m."createdAt",
         m.purpose, m.ending, m."inputTokens" AS i, m."outputTokens" AS o,
         ${charge(Prisma.sql`e.plan->'prices'->(m."modelEntryId"::text)`)} AS usd
  FROM "PlatformModelCall" m LEFT JOIN "Trial" t ON t.id=m."trialId"
  LEFT JOIN "Run" r ON r.id=t."runId" LEFT JOIN "Experiment" e ON e.id=r."experimentId"
  LEFT JOIN LATERAL (
    SELECT "inputPricePerMillion","cachedInputPricePerMillion","outputPricePerMillion" FROM "ModelEntryVersion" v
    WHERE v."modelEntryId"=m."modelEntryId" AND v."createdAt"<=m."createdAt"
    ORDER BY v.number DESC LIMIT 1
  ) price ON m."costUsd" IS NULL`;

export async function platformCost(db: Prisma.TransactionClient, filter: Prisma.Sql) {
  const rows = await db.$queryRaw`
    SELECT COUNT(*)::int AS calls, ${totalCost} AS usd FROM (${platformCalls}) calls
    WHERE ending <> 'refused_over_budget' AND ${filter}`;
  return z.tuple([z.object({ calls: z.number(), usd: z.number().nullable() })]).parse(rows)[0];
}
