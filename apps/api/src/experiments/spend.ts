import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import type { SpendReport } from './results.schema.js';
import type { Estimate } from './estimate.js';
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
      ${pricedCalls([id])}
      SELECT COALESCE(SUM(i),0) + COALESCE(SUM(o),0) AS tokens,
             COALESCE(SUM(usd),0) AS dollars,
             COUNT(i) = COUNT(*) AND COUNT(o) = COUNT(*) AS "allTokens",
             COUNT(usd) = COUNT(*) AS "allCosts" FROM priced
    `
    )[0],
  );
  return {
    dollars,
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

/** The same source for the cap, comparisons and both spend views. */
function pricedCalls(ids: string[]) {
  return Prisma.sql`
      WITH calls AS (
        SELECT e.id AS experiment, a.id AS attempt, a.number, a."trialId", m.purpose,
               m."inputTokens" AS i, m."outputTokens" AS o, m."costUsd" AS cost,
               e.plan->'prices'->(v."modelEntryId"::text) AS price
        FROM "Experiment" e JOIN "Run" r ON r."experimentId" = e.id
        JOIN "ConfigVersion" v ON v.id = r."configVersionId"
        JOIN "Trial" t ON t."runId" = r.id
        JOIN "Attempt" a ON a."trialId" = t.id
        JOIN "ModelCall" m ON m."attemptId" = a.id
        WHERE e.id = ANY(${ids}::uuid[]) AND m.ending <> 'refused_over_budget'
        UNION ALL
        SELECT e.id, NULL::uuid, NULL::integer, m."trialId", m.purpose,
               m."inputTokens", m."outputTokens", m."costUsd",
               e.plan->'prices'->(m."modelEntryId"::text)
        FROM "PlatformModelCall" m JOIN "Trial" t ON t.id=m."trialId" JOIN "Run" r ON r.id=t."runId"
        JOIN "Experiment" e ON e.id=r."experimentId"
        WHERE e.id = ANY(${ids}::uuid[]) AND m.purpose IN ('judge','failure_suggestion') AND m.ending <> 'refused_over_budget'
      ), priced AS (
        SELECT experiment, attempt, number, "trialId", purpose, i, o, COALESCE(cost, (
          i * (price->>'inputUsdPerMillion')::numeric +
          o * (price->>'outputUsdPerMillion')::numeric
        ) / 1000000) AS usd FROM calls
      )
  `;
}

const cost = Prisma.sql`CASE WHEN COUNT(usd) = COUNT(*) THEN COALESCE(SUM(usd), 0)::float8 END`;

export async function attemptFigures(database: Prisma.TransactionClient, id: string) {
  const rows = await database.$queryRaw`
    ${pricedCalls([id])}
    SELECT attempt, ${cost} AS usd,
      CASE WHEN COUNT(i::bigint + o) = COUNT(*) THEN (SUM(i) + SUM(o))::float8 END AS tokens
    FROM priced WHERE purpose = 'agent' GROUP BY attempt
  `;
  const costs = z
    .array(
      z.object({ attempt: z.string(), tokens: z.number().nullable(), usd: z.number().nullable() }),
    )
    .parse(rows);
  return new Map(costs.map((row) => [row.attempt, row]));
}

/** What the agent's calls of one trial cost, by attempt, and in all for null. */
export async function trialSpend(
  database: Prisma.TransactionClient,
  experimentId: string,
  trialId: string,
) {
  const rows = await database.$queryRaw`
    ${pricedCalls([experimentId])}
    SELECT attempt, ${cost} AS usd FROM priced
    WHERE purpose = 'agent' AND "trialId" = ${trialId}::uuid GROUP BY GROUPING SETS ((attempt), ())
  `;
  const costs = z
    .array(z.object({ attempt: z.string().nullable(), usd: z.number().nullable() }))
    .parse(rows);
  // An attempt that made no call that reached the model cost nothing.
  return (attempt: string | null) => {
    const row = costs.find((one) => one.attempt === attempt);
    return row ? row.usd : 0;
  };
}

export async function experimentCosts(database: Prisma.TransactionClient, ids: string[]) {
  const rows = await database.$queryRaw`
    ${pricedCalls(ids)}
    SELECT experiment, ${cost} AS usd FROM priced GROUP BY experiment
  `;
  const costs = z
    .array(z.object({ experiment: z.string(), usd: z.number().nullable() }))
    .parse(rows);
  return new Map(costs.map(({ experiment, usd }) => [experiment, usd]));
}

export async function spendReport(
  database: Prisma.TransactionClient,
  id: string,
  estimate: Estimate | null,
): Promise<SpendReport> {
  // A later attempt need not have made a call of its own.
  const rows = await database.$queryRaw`
    ${pricedCalls([id])}, classified AS (
      SELECT usd, CASE WHEN EXISTS (
        SELECT 1 FROM "Attempt" later WHERE later."trialId" = p."trialId" AND later.number > p.number
      ) THEN 'retries' ELSE purpose::text END AS line FROM priced p
    )
    SELECT line, ${cost} AS usd FROM classified GROUP BY GROUPING SETS ((line), ())
  `;
  const costs = z
    .array(z.object({ line: z.string().nullable(), usd: z.number().nullable() }))
    .parse(rows);
  const actual = (line: string | null) => {
    const row = costs.find((one) => one.line === line);
    return row ? row.usd : 0;
  };
  const total = actual(null);
  const hasJudge = costs.some((row) => row.line === 'judge');
  return {
    estimate,
    agentCostOnly: !hasJudge && !costs.some((row) => row.line === 'failure_suggestion'),
    failureSuggestions: { actualUsd: actual('failure_suggestion') },
    judge: {
      ...(estimate?.judge ? { estimatedUsd: estimate.judge.costUsd } : {}),
      actualUsd: actual('judge'),
    },
    agents: {
      estimatedUsd:
        estimate?.configs.reduce<number | null>(
          (sum, c) => (sum === null || c.costUsd === null ? null : sum + c.costUsd),
          0,
        ) ?? null,
      actualUsd: actual('agent'),
    },
    retries: { estimated: 'Not estimated', actualUsd: actual('retries') },
    none: [
      ...(hasJudge ? [] : ['Judge']),
      'Pilot runs',
      'Model tests',
      'Web drafts',
      'Chats',
      'API calls',
    ],
    total: { actualUsd: total, incomplete: total === null },
  };
}

/** The download includes all attempts and all judge calls, separately from comparison costs. */
export async function trialCosts(database: Prisma.TransactionClient, id: string) {
  const rows = await database.$queryRaw`
 ${pricedCalls([id])}
 SELECT "trialId",purpose::text AS purpose, ${cost} AS usd
 FROM priced WHERE "trialId" IS NOT NULL GROUP BY "trialId",purpose`;
  const costs = z
    .array(z.object({ trialId: z.string(), purpose: z.string(), usd: z.number().nullable() }))
    .parse(rows);
  const index = new Map(costs.map((row) => [row.trialId + row.purpose, row]));
  return (trialId: string, purpose: 'agent' | 'judge') => {
    const row = index.get(trialId + purpose);
    return row ? row.usd : 0;
  };
}
