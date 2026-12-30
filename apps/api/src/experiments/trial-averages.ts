import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { averagesSchema, type TrialAverages } from './estimate.js';
import type { Plan } from './plan.js';

/**
 * Each execution has a private ID. Match earlier trials by effective settings, but return only
 * this plan's own IDs (cell keys in previews). Historical plans still match by version ID.
 * Count attempt time once and omit trials with unreported usage or no timing evidence.
 */
export async function readTrialAverages(
  database: Prisma.TransactionClient,
  projectId: string,
  plan: Plan,
): Promise<Record<string, TrialAverages>> {
  const selected = new Map<string, string>();
  if (plan.matrix) {
    for (const cell of plan.matrix.cells)
      if (cell.configVersionId && cell.resolved && !cell.equivalentTo)
        selected.set(cell.resolved.contentHash, cell.configVersionId);
  } else {
    if (plan.baselineId) selected.set(plan.baselineId, plan.baselineId);
    for (const { configVersionId } of plan.compared) selected.set(configVersionId, configVersionId);
  }
  if (!selected.size) return {};
  const match = plan.matrix
    ? Prisma.sql`c."modelConfigVersionId" IS NOT NULL AND c."contentHash" = chosen.setup`
    : Prisma.sql`c."modelConfigVersionId" IS NULL AND c.id = chosen.setup::uuid`;
  const rows = await database.$queryRaw`
    WITH attempts AS (
      SELECT t.id AS trial, chosen.version, a.id,
             SUM(m."inputTokens") AS inputs, SUM(COALESCE(m."cachedInputTokens",0)) AS cached, SUM(m."outputTokens") AS outputs,
             COUNT(m."inputTokens") = COUNT(m.position) AND
             COUNT(m."outputTokens") = COUNT(m.position) AS known,
             EXTRACT(EPOCH FROM (a."endedAt" - a."startedAt")) -
               COALESCE(SUM(m."rateLimitWaitMs"), 0) / 1000.0 AS seconds
      FROM "Trial" t JOIN "Attempt" a ON a."trialId" = t.id
      JOIN "ConfigVersion" c ON c.id=t."configVersionId"
      JOIN unnest(${[...selected.keys()]}::text[], ${[...selected.values()]}::text[])
        AS chosen(setup, version) ON ${match}
      LEFT JOIN "ModelCall" m ON m."attemptId" = a.id AND m.ending <> 'refused_over_budget'
      WHERE NOT t.pilot AND t."projectId" = ${projectId}::uuid AND t.state IN ('graded', 'fault')
      GROUP BY t.id, chosen.version, a.id
    ), trials AS (
      SELECT trial, version, SUM(inputs) AS inputs, SUM(cached) AS cached, SUM(outputs) AS outputs,
             SUM(GREATEST(seconds, 0)) AS seconds
      FROM attempts GROUP BY trial, version
      HAVING BOOL_AND(known AND seconds IS NOT NULL) AND COUNT(inputs) > 0
    )
    SELECT version, AVG(inputs)::float8 AS "inputTokens", AVG(cached)::float8 AS "cachedInputTokens", AVG(outputs)::float8 AS "outputTokens",
           AVG(seconds)::float8 AS seconds FROM trials GROUP BY version
  `;
  const averages = z.array(averagesSchema.extend({ version: z.string() })).parse(rows);
  return Object.fromEntries(averages.map(({ version, ...figures }) => [version, figures]));
}
