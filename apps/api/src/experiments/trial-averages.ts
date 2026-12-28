import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { averagesSchema, type TrialAverages } from './estimate.js';

/**
 * A draft can switch to any config version in the project. Give it the usable earlier trials of
 * each, so the client can estimate a change without saving it. Count the time of each attempt
 * once, however many calls it made. Omit a trial with unreported usage or no timing evidence.
 */
export async function readTrialAverages(
  database: Prisma.TransactionClient,
  projectId: string,
): Promise<Record<string, TrialAverages>> {
  const rows = await database.$queryRaw`
    WITH attempts AS (
      SELECT t.id AS trial, t."configVersionId" AS version, a.id,
             SUM(m."inputTokens") AS inputs, SUM(m."outputTokens") AS outputs,
             COUNT(m."inputTokens") = COUNT(m.position) AND
             COUNT(m."outputTokens") = COUNT(m.position) AS known,
             EXTRACT(EPOCH FROM (a."endedAt" - a."startedAt")) -
               COALESCE(SUM(m."rateLimitWaitMs"), 0) / 1000.0 AS seconds
      FROM "Trial" t JOIN "Attempt" a ON a."trialId" = t.id
      JOIN "ConfigVersion" c ON c.id=t."configVersionId" AND c."modelConfigVersionId" IS NULL
      LEFT JOIN "ModelCall" m ON m."attemptId" = a.id AND m.ending <> 'refused_over_budget'
      WHERE NOT t.pilot AND t."projectId" = ${projectId}::uuid AND t.state IN ('graded', 'fault')
      GROUP BY t.id, a.id
    ), trials AS (
      SELECT trial, version, SUM(inputs) AS inputs, SUM(outputs) AS outputs,
             SUM(GREATEST(seconds, 0)) AS seconds
      FROM attempts GROUP BY trial, version
      HAVING BOOL_AND(known AND seconds IS NOT NULL) AND COUNT(inputs) > 0
    )
    SELECT version, AVG(inputs)::float8 AS "inputTokens", AVG(outputs)::float8 AS "outputTokens",
           AVG(seconds)::float8 AS seconds FROM trials GROUP BY version
  `;
  const averages = z.array(averagesSchema.extend({ version: z.string() })).parse(rows);
  return Object.fromEntries(averages.map(({ version, ...figures }) => [version, figures]));
}
