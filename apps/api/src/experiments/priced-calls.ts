import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';

// Reported cost wins. Otherwise use the agreed plan price, then the version
// pinned to the trial or chat, or in force at the time of a platform call.
const charge = Prisma.sql`COALESCE(m."costUsd",(
    (m."inputTokens" - COALESCE(m."cachedInputTokens",0)) * rate.input +
    COALESCE(m."cachedInputTokens",0) * rate.cached +
    m."outputTokens" * rate.output
    )/1000000)`;

// What a million tokens cost. OFFSET 0 keeps the rates from being worked out again for each call
// and each term of its charge.
function rates(price = Prisma.sql`NULL::jsonb`) {
  // A manual price without a cache tier applies to every input token.
  return Prisma.sql`CROSS JOIN LATERAL (
    SELECT COALESCE((${price}->>'inputUsdPerMillion')::numeric,price."inputPricePerMillion") AS input,
      COALESCE((${price}->>'cachedInputUsdPerMillion')::numeric,(${price}->>'inputUsdPerMillion')::numeric,
        price."cachedInputPricePerMillion",price."inputPricePerMillion") AS cached,
      COALESCE((${price}->>'outputUsdPerMillion')::numeric,price."outputPricePerMillion") AS output
    OFFSET 0
  ) rate`;
}

export const totalCost = Prisma.sql`CASE WHEN COUNT(usd) = COUNT(*) THEN COALESCE(SUM(usd), 0)::float8 END`;

// A replay reserves replies together. Charge each call when it runs, not at the reservation.
export const chatCalls = Prisma.sql`
  SELECT c."projectId", c."deploymentId", m."replyId", m.position, m.purpose,
         (trace.event->>'time')::timestamptz AS "createdAt",
         m."inputTokens" AS i, m."outputTokens" AS o, ${charge} AS usd
  FROM "ChatModelCall" m JOIN "ChatReply" r ON r.id=m."replyId"
  JOIN "ChatTraceEvent" trace ON trace."replyId"=m."replyId" AND trace.position=m.position
  JOIN "ChatSession" s ON s.id=r."sessionId" JOIN "Chat" c ON c.id=s."chatId"
  LEFT JOIN "ModelEntryVersion" price ON price.id=(c.config->>'familyId')::uuid
  ${rates()}
  WHERE m.ending<>'refused_over_budget'`;

// OFFSET 0 here has PostgreSQL unpack the whole plan of an experiment once and not for each price.
const agreedPrices = Prisma.sql`(SELECT id, plan->'prices' AS prices FROM "Experiment" OFFSET 0)`;

// Keep the manual precedence in priceFor. The fallback join uses the exact trial pin.
const pinned = Prisma.sql`e.prices->(v."modelEntryVersionId"::text)`;
const shared = Prisma.sql`e.prices->(v."modelEntryId"::text)`;
const trialPrice = Prisma.sql`COALESCE(
  CASE WHEN ${pinned}->>'catalog' IS NULL THEN ${pinned} END,
  CASE WHEN ${shared}->>'catalog' IS NULL THEN ${shared} END,
  ${pinned}
)`;

export const trialCalls = Prisma.sql`
  SELECT t."projectId", r."experimentId" AS experiment, t.id AS "trialId", t."crossCheckId", t."runId",
         a.id AS attempt, a.number, m.at, m.purpose, m.ending,
         m."inputTokens" AS i, m."outputTokens" AS o, m."cachedInputTokens" AS cached, t."modelEntryVersionId", ${charge} AS usd
  FROM "ModelCall" m JOIN "Attempt" a ON a.id=m."attemptId"
  JOIN "Trial" t ON t.id=a."trialId" JOIN "ConfigVersion" v ON v.id=t."configVersionId"
  LEFT JOIN "ModelEntryVersion" price ON price.id=t."modelEntryVersionId"
  LEFT JOIN "Run" r ON r.id=t."runId"
  LEFT JOIN ${agreedPrices} e ON e.id=COALESCE(r."experimentId", (
    SELECT source."experimentId" FROM "CrossCheck" c
    JOIN "Trial" original ON original.id=c."trialId" JOIN "Run" source ON source.id=original."runId"
    WHERE c.id=t."crossCheckId"
  ))
  ${rates(trialPrice)}`;

export const platformCalls = Prisma.sql`
  SELECT m.id, m."projectId", r."experimentId" AS experiment, m."trialId", m."workId", m."createdAt",
         m.purpose, m.ending, m."inputTokens" AS i, m."outputTokens" AS o,
         ${charge} AS usd
  FROM "PlatformModelCall" m LEFT JOIN "Trial" t ON t.id=m."trialId"
  LEFT JOIN "Run" r ON r.id=t."runId" LEFT JOIN ${agreedPrices} e ON e.id=r."experimentId"
  LEFT JOIN LATERAL (
    SELECT "inputPricePerMillion","cachedInputPricePerMillion","outputPricePerMillion" FROM "ModelEntryVersion" v
    WHERE v."modelEntryId"=m."modelEntryId" AND v."createdAt"<=m."createdAt"
    ORDER BY v.number DESC LIMIT 1
  ) price ON m."costUsd" IS NULL
  ${rates(Prisma.sql`e.prices->(m."modelEntryId"::text)`)}`;

export async function platformCost(db: Prisma.TransactionClient, filter: Prisma.Sql) {
  const rows = await db.$queryRaw`
    SELECT COUNT(*)::int AS calls, ${totalCost} AS usd FROM (${platformCalls}) calls
    WHERE ending <> 'refused_over_budget' AND ${filter}`;
  return z.tuple([z.object({ calls: z.number(), usd: z.number().nullable() })]).parse(rows)[0];
}
