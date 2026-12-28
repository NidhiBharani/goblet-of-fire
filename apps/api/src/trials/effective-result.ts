import { z } from 'zod';
import { diagnosisInput } from './failures.schema.js';
import {
  type Diagnosis,
  type TrialScore,
  Prisma,
  TrialResult as StoredResult,
} from '../generated/prisma/client.js';
import type { TrialResult } from './trial.schema.js';

export function resultFields(number: number, recorded: boolean | Date = false) {
  return {
    scores: { where: { number }, select: { ending: true, taskVersionId: true, number: true } },
    diagnoses: {
      where:
        recorded instanceof Date
          ? { at: { lte: recorded } }
          : recorded
            ? { afterCompletion: false }
            : {},
      orderBy: { number: 'desc' },
      take: 1,
    },
  } satisfies Prisma.TrialSelect;
}

export function effectiveResult(
  ending: TrialResult | null | undefined,
  score?: Pick<TrialScore, 'ending' | 'taskVersionId' | 'number'> | null,
  diagnosis?: Pick<Diagnosis, 'cause' | 'taskVersionId'>,
): TrialResult | null {
  const result = score?.ending ?? ending ?? null;
  if (!diagnosis || !result) return result;
  if (diagnosis.cause === 'task') {
    if (score && score.number > 1 && score.taskVersionId !== diagnosis.taskVersionId) return result;
    return 'not_scored_task_fault';
  }
  if (diagnosis.cause === 'platform') return 'not_scored_platform_fault';
  return result.startsWith('failed_') && result !== 'failed_awaiting_diagnosis'
    ? result
    : 'failed_diagnosed';
}

export function countsAs(result: TrialResult | null, leaveOut = false) {
  if (!result) return null;
  if (result === 'passed') return 'passed';
  if (result.startsWith('not_scored_') || (leaveOut && result === 'failed_awaiting_diagnosis'))
    return 'not-scored';
  return 'failed';
}

const evidenceRows = z.array(
  z
    .object({
      contentHash: z.string().regex(/^[a-f0-9]{64}$/),
      number: z.int().positive(),
      ending: z.enum(StoredResult),
      taskVersionId: z.guid(),
      cause: diagnosisInput.shape.cause.nullable(),
      diagnosedVersion: z.guid().nullable(),
    })
    .refine((row) => (row.cause === null) === (row.diagnosedVersion === null)),
);

/** Use only the official score of an included task, and the same live diagnosis as task results. */
export async function evaluatedSettings(
  tx: Prisma.TransactionClient,
  projectId: string,
  hashes: string[],
  run?: { experimentId: string; configVersionId: string },
) {
  const evaluated = new Set<string>();
  if (!hashes.length) return evaluated;
  const rows = await tx.$queryRaw`
    SELECT DISTINCT v."contentHash", s.number, s.ending, s."taskVersionId",
                    d.cause, d."taskVersionId" AS "diagnosedVersion"
    FROM "ConfigVersion" v JOIN "Run" r ON r."configVersionId"=v.id
    JOIN "Trial" t ON t."runId"=r.id AND t."configVersionId"=v.id
    JOIN "TaskVersion" task ON task.id=t."taskVersionId"
    JOIN "ScoreVersion" official ON official."experimentId"=r."experimentId" AND official.official
    JOIN "TrialScore" s ON s."trialId"=t.id AND s.number=official.number
    LEFT JOIN LATERAL (
      SELECT cause, "taskVersionId" FROM "Diagnosis" WHERE "trialId"=t.id ORDER BY number DESC LIMIT 1
    ) d ON true
    WHERE r."projectId"=${projectId}::uuid AND t."projectId"=${projectId}::uuid
      AND v."contentHash"=ANY(${hashes}::text[]) AND v."modelConfigVersionId" IS NOT NULL
      AND NOT (official.excluded @> jsonb_build_array(jsonb_build_object('taskId',task."taskId")))
      ${run ? Prisma.sql`AND r."experimentId"=${run.experimentId}::uuid AND v.id=${run.configVersionId}::uuid` : Prisma.empty}`;
  for (const score of evidenceRows.parse(rows)) {
    const { cause, diagnosedVersion } = score;
    const diagnosis =
      cause && diagnosedVersion ? { cause, taskVersionId: diagnosedVersion } : undefined;
    const result = effectiveResult(null, score, diagnosis);
    if (result && countsAs(result) !== 'not-scored') evaluated.add(score.contentHash);
  }
  return evaluated;
}
