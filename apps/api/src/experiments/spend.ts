import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import type { SpendingCap } from './plan.js';

const totals = z.object({
  tokens: z.bigint(),
  dollars: z.instanceof(Prisma.Decimal),
  allTokens: z.boolean(),
  allCosts: z.boolean(),
});

/**
 * Read each recorded call once. Unreported usage leaves the total unknown (ADR-0012).
 * What is known still counts towards the cap. PostgreSQL adds dollars as decimals.
 */
export async function readSpend(database: Prisma.TransactionClient, id: string) {
  const { tokens, dollars, allTokens, allCosts } = totals.parse(
    (
      await database.$queryRaw<unknown[]>`
      WITH calls AS (
        SELECT m."inputTokens" AS i, m."outputTokens" AS o, m."costUsd" AS cost,
               e.plan->'prices'->(v."modelEntryId"::text) AS price
        FROM "Experiment" e JOIN "Run" r ON r."experimentId" = e.id
        JOIN "ConfigVersion" v ON v.id = r."configVersionId"
        JOIN "Trial" t ON t."runId" = r.id
        JOIN "Attempt" a ON a."trialId" = t.id
        JOIN "ModelCall" m ON m."attemptId" = a.id
        WHERE e.id = ${id}::uuid AND m.ending <> 'refused_over_budget'
      ), priced AS (
        SELECT i, o, COALESCE(cost, (
          i * (price->>'inputUsdPerMillion')::numeric +
          o * (price->>'outputUsdPerMillion')::numeric
        ) / 1000000) AS usd FROM calls
      )
      SELECT COALESCE(SUM(i),0) + COALESCE(SUM(o),0) AS tokens,
             COALESCE(SUM(usd),0) AS dollars,
             COUNT(i) = COUNT(*) AND COUNT(o) = COUNT(*) AS "allTokens",
             COUNT(usd) = COUNT(*) AS "allCosts" FROM priced
    `
    )[0],
  );
  return {
    reaches: (cap: SpendingCap) =>
      cap.unit === 'tokens' ? tokens >= cap.amount : dollars.gte(cap.amount),
    budget(cap: SpendingCap | null) {
      const costUsd = allCosts ? dollars.toNumber() : null;
      const used = allTokens ? Number(tokens) : null;
      const amount = cap?.unit === 'usd' ? costUsd : used;
      return {
        cap,
        costUsd,
        tokens: used,
        shareUsed: cap && amount !== null ? amount / cap.amount : null,
      };
    },
  };
}
