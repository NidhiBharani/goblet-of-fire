import { ConflictException } from '@nestjs/common';
import { parseTraceEvent, type TraceEvent } from '@goblet/contracts';
import { z } from 'zod';
import { redact } from '../chat/chats.js';
import { type Prisma, TrialResult as StoredResult } from '../generated/prisma/client.js';
import { effectiveResult } from './effective-result.js';
import { diagnosisSchema, type oraclePagination } from './failures.schema.js';
import {
  oracleFailureSchema,
  oracleFailuresSchema,
  trialStateSchema,
  type TrialAnswer,
} from './trial.schema.js';

const pageSchema = z.object({
  total: z.int().nonnegative(),
  rows: z.array(
    z.object({
      trialId: z.guid(),
      taskName: z.string(),
      configName: z.string(),
      state: trialStateSchema,
      ending: z.enum(StoredResult),
      score: z
        .object({
          number: z.int().positive(),
          ending: z.enum(StoredResult),
          taskVersionId: z.guid(),
        })
        .nullable(),
      diagnosis: diagnosisSchema.nullable(),
    }),
  ),
});

export function evidenceText(text: string) {
  return redact(text)
    .replace(/\bBearer\s+[^\s"',]+/gi, 'Bearer [removed]')
    .replace(
      /\b(?:[\w-]*[_-])?(?:api[_-]?key|password|token|secret|authorization)["']?\s*[:=]\s*["']?[^\s"',]+/gi,
      '[removed]',
    );
}

function clean(_field: string, value: unknown) {
  return typeof value === 'string' ? evidenceText(value) : value;
}

/** Page after selecting the last attempt and official score, including excluded failures for correction. */
export async function oracleFailures(
  db: Prisma.TransactionClient,
  projectId: string,
  { limit, offset }: z.infer<typeof oraclePagination>,
) {
  const [page] = z.array(pageSchema).parse(
    await db.$queryRaw`
    WITH candidates AS (
      SELECT t.id AS "trialId", t."createdAt", t.state, t."taskVersionId", t."configVersionId",
             COALESCE(s.ending, a.ending) AS ending, s.number AS "scoreNumber",
             s."taskVersionId" AS "scoredVersion", d.id AS "diagnosisId"
      FROM "Trial" t
      LEFT JOIN "Run" r ON r.id=t."runId"
      LEFT JOIN "ScoreVersion" v ON v."experimentId"=r."experimentId" AND v.official
      LEFT JOIN "TrialScore" s ON s."trialId"=t.id AND s.number=COALESCE(v.number, 1)
      LEFT JOIN LATERAL (
        SELECT ending FROM "Attempt" WHERE "trialId"=t.id ORDER BY number DESC LIMIT 1
      ) a ON true
      LEFT JOIN LATERAL (
        SELECT id, cause, "taskVersionId" FROM "Diagnosis" WHERE "trialId"=t.id ORDER BY number DESC LIMIT 1
      ) d ON true
      WHERE t."projectId"=${projectId}::uuid
        AND (t.state IN ('graded','fault') OR (t.state IN ('completed','timed_out') AND s.number IS NOT NULL))
        AND (starts_with(COALESCE(s.ending, a.ending)::text, 'failed_') OR
          (d.id IS NOT NULL AND COALESCE(s.ending, a.ending) IS NOT NULL
           AND NOT (s.ending IS NOT DISTINCT FROM 'passed' AND d.cause='task' AND s.number>1 AND s."taskVersionId"<>d."taskVersionId")))
    ), page AS (
      SELECT * FROM candidates ORDER BY "createdAt" DESC, "trialId" DESC LIMIT ${limit} OFFSET ${offset}
    )
    SELECT (SELECT count(*)::int FROM candidates) AS total,
      COALESCE(jsonb_agg(jsonb_build_object(
        'trialId', p."trialId", 'state', p.state, 'taskName', task.name, 'configName', c.name,
        'ending', p.ending, 'diagnosis', to_jsonb(d),
        'score', CASE WHEN p."scoreNumber" IS NOT NULL THEN jsonb_build_object(
          'number', p."scoreNumber", 'ending', p.ending, 'taskVersionId', p."scoredVersion") END
      ) ORDER BY p."createdAt" DESC, p."trialId" DESC), '[]') AS rows
    FROM page p
    JOIN "TaskVersion" tv ON tv.id=p."taskVersionId" JOIN "Task" task ON task.id=tv."taskId"
    JOIN "ConfigVersion" cv ON cv.id=p."configVersionId" JOIN "Config" c ON c.id=cv."configId"
    LEFT JOIN "Diagnosis" d ON d.id=p."diagnosisId"`,
  );
  if (!page) throw new Error('Missing failure count.');
  const failures = page.rows.map(({ ending, score, ...row }) => ({
    ...row,
    result: effectiveResult(ending, score, row.diagnosis ?? undefined),
  }));
  return oracleFailuresSchema.parse(
    JSON.parse(JSON.stringify({ total: page.total, limit, offset, failures }, clean)),
  );
}

// Keep order, tool identity, errors and timings. Never forward system instructions, private memory,
// tool payloads or reasoning. TraceEvent validation also excludes unrecognised top-level fields.
function limitedEvent(raw: unknown): TraceEvent {
  const event = parseTraceEvent(raw);
  switch (event.type) {
    case 'message':
      return {
        ...event,
        reasoning: null,
        text: event.sender === 'system' ? '[removed]' : event.text,
      };
    case 'memory_loaded':
      return { ...event, source: '[removed]', text: '[removed]' };
    case 'memory_written':
      return { ...event, source: '[removed]', before: null, after: null };
    case 'tool_call':
      return { ...event, arguments: '[removed]' };
    case 'tool_result':
      return { ...event, output: '[removed]' };
    case 'model_call':
      return { ...event, cost_usd: null };
    default:
      return event;
  }
}

/** The caller supplies the ordinary trial read with reference answers disabled. */
export function oracleFailure(trial: TrialAnswer) {
  const diagnosis = trial.diagnoses[0] ?? null;
  if (!(
    trial.result?.startsWith('failed_') ||
    (diagnosis && trial.result?.startsWith('not_scored_'))
  ))
    throw new ConflictException('Choose a failed trial.');
  const { checks, criteria, score, passMark, reason } = trial.grading;
  const evidence = {
    trialId: trial.id,
    taskName: trial.task.name,
    configName: trial.config.name,
    state: trial.state,
    result: trial.result,
    category: trial.category,
    diagnosis,
    diagnoses: trial.diagnoses,
    grading: {
      score,
      passMark,
      reason,
      criteria,
      checks: checks.map((c) =>
        c.type === 'unit_tests' ? { ...c, looked_at: 'Unit tests', found: null } : c,
      ),
    },
    attempts: trial.attempts.map(({ number, ending, reason, trace, cutOffAfter, output }) => ({
      number,
      ending,
      reason,
      cutOffAfter,
      finalAnswer: output?.finalAnswer ?? null,
      trace: trace.map(limitedEvent),
    })),
  };
  return oracleFailureSchema.parse(JSON.parse(JSON.stringify(evidence, clean)));
}
