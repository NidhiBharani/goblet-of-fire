import { Prisma } from '../generated/prisma/client.js';

// Reported cost wins. Otherwise use the agreed plan price, then the version
// pinned to the trial or in force at the time of a platform call.
function charge(model: Prisma.Sql) {
  const price = Prisma.sql`e.plan->'prices'->(${model}::text)`;
  return Prisma.sql`COALESCE(m."costUsd",(
    m."inputTokens" * COALESCE((${price}->>'inputUsdPerMillion')::numeric,price."inputPricePerMillion") +
    m."outputTokens" * COALESCE((${price}->>'outputUsdPerMillion')::numeric,price."outputPricePerMillion")
    )/1000000)`;
}

export const trialCalls = Prisma.sql`
  SELECT t."projectId", r."experimentId" AS experiment, t.id AS "trialId", t."crossCheckId", t."runId",
         a.id AS attempt, a.number, a."startedAt", m.position, m.purpose, m.ending,
         m."inputTokens" AS i, m."outputTokens" AS o, ${charge(Prisma.sql`v."modelEntryId"`)} AS usd
  FROM "ModelCall" m JOIN "Attempt" a ON a.id=m."attemptId"
  JOIN "Trial" t ON t.id=a."trialId" JOIN "ConfigVersion" v ON v.id=t."configVersionId"
  LEFT JOIN "ModelEntryVersion" price ON price.id=t."modelEntryVersionId"
  LEFT JOIN "Run" r ON r.id=t."runId" LEFT JOIN "Experiment" e ON e.id=r."experimentId"`;

export const platformCalls = Prisma.sql`
  SELECT m."projectId", r."experimentId" AS experiment, m."trialId", m."workId", m."createdAt",
         m.purpose, m.ending, m."inputTokens" AS i, m."outputTokens" AS o,
         ${charge(Prisma.sql`m."modelEntryId"`)} AS usd
  FROM "PlatformModelCall" m LEFT JOIN "Trial" t ON t.id=m."trialId"
  LEFT JOIN "Run" r ON r.id=t."runId" LEFT JOIN "Experiment" e ON e.id=r."experimentId"
  LEFT JOIN LATERAL (
    SELECT "inputPricePerMillion","outputPricePerMillion" FROM "ModelEntryVersion" v
    WHERE v."modelEntryId"=m."modelEntryId" AND v."createdAt"<=m."createdAt"
    ORDER BY v.number DESC LIMIT 1
  ) price ON m."costUsd" IS NULL`;
