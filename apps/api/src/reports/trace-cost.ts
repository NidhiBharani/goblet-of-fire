import { trialCalls } from '../experiments/priced-calls.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Db } from '../trail/sources.js';

// Retrospective rates fill only gaps in display estimates. They never alter spend caps.
const agentCalls = Prisma.sql`
  SELECT c."trialId", c."runId", c.attempt, c.experiment, c.i::bigint + c.o AS tokens,
         c.cached, COALESCE(c.usd, (
           (c.i - COALESCE(c.cached,0)) * p."inputPerMillion" +
           COALESCE(c.cached,0) * p."cachedPerMillion" + c.o * p."outputPerMillion") / 1000000) AS usd
  FROM (${trialCalls}) c LEFT JOIN "TracePrice" p
    ON p."experimentId" = c.experiment AND p."modelEntryVersionId" = c."modelEntryVersionId"
  WHERE c.purpose = 'agent' AND c.ending <> 'refused_over_budget'`;

// Include every attempt, even on tasks excluded from the paired score.
export async function traceCost(db: Db, experiment: string, baseline: string) {
  const [row] = await db.$queryRaw<
    {
      calls: number;
      priced: number;
      tokens: number;
      usd: number;
      baselineCalls: number;
      baselinePriced: number;
      /** Of the priced calls alone, so with any other call the run may have cost more. */
      baselineUsd: number | null;
    }[]
  >`
    WITH calls AS (
      SELECT "runId" = ${baseline}::uuid AS base, tokens, usd
      FROM (${agentCalls}) c WHERE experiment = ${experiment}::uuid
    )
    SELECT count(*)::int AS calls, count(usd)::int AS priced,
           coalesce(sum(tokens),0)::float8 AS tokens, sum(usd)::float8 AS usd,
           count(*) FILTER (WHERE base)::int AS "baselineCalls",
           count(usd) FILTER (WHERE base)::int AS "baselinePriced",
           sum(usd) FILTER (WHERE base)::float8 AS "baselineUsd"
    FROM calls HAVING count(usd) > 0`;
  return row;
}

// Run figures use only the final attempt. Keep coverage separate from measured
// figures so a cancelled call is never reported as a known zero or given an interval.
type TrialUsage = {
  id: string;
  calls: number;
  recorded: number;
  priced: number;
  tokens: number;
  usd: number;
};

export async function runUsage(db: Db, ids: string[]) {
  const rows = await db.$queryRaw<TrialUsage[]>`
    SELECT c."trialId" AS id, count(*)::int AS calls,
           count(c.tokens)::int AS recorded, coalesce(sum(c.tokens),0)::float8 AS tokens,
           count(c.usd)::int AS priced, coalesce(sum(c.usd),0)::float8 AS usd
    FROM (${agentCalls}) c
    WHERE c."runId" = ANY(${ids}::uuid[]) AND c.attempt = (
      SELECT a.id FROM "Attempt" a WHERE a."trialId" = c."trialId" ORDER BY a.number DESC LIMIT 1
    )
    GROUP BY c."trialId"`;
  return new Map(rows.map((row) => [row.id, row]));
}

export function usagePerTrial(rows: (TrialUsage | undefined)[]) {
  let calls = 0,
    recorded = 0,
    priced = 0,
    tokens = 0,
    usd = 0;
  for (const row of rows) {
    if (!row) continue;
    calls += row.calls;
    recorded += row.recorded;
    priced += row.priced;
    tokens += row.tokens;
    usd += row.usd;
  }
  if (!recorded) return undefined;
  return {
    calls,
    recorded,
    priced,
    tokens: tokens / rows.length,
    usd: priced ? usd / rows.length : null,
  };
}
