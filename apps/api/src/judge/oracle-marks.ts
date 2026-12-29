import {
  parseJudgeMarksRequest,
  parseRubricResult,
  type JudgeMarksRequest,
} from '@goblet/contracts';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { toJson } from '../database/to-json.js';
import type { Database } from '../database/database.js';
import { callInternal } from '../orchestrator/internal-call.js';

export class AwaitingOracle extends Error {}
type Evidence = Omit<JudgeMarksRequest, 'marks'>;

/** A resumed score version can only consume the marks of this exact trial and executed prefix. */
export async function oracleRubric(
  db: Database,
  scoreVersionId: string,
  trialId: string,
  step: number | null,
  evidence: Evidence,
) {
  const key = { scoreVersionId, trialId, position: step ?? 0 };
  const { rubric } = await db.oracleAssessment.upsert({
    where: { scoreVersionId_trialId_position: key },
    // Store only the rubric and executed prefix. File bodies live on the retained attempt.
    create: {
      ...key,
      evidence: toJson({
        through: evidence.trajectory.length,
        criteria: evidence.criteria,
        pass_mark: evidence.pass_mark,
      }),
    },
    update: {},
    select: { rubric: true },
  });
  if (!rubric) throw new AwaitingOracle();
  return parseRubricResult(rubric);
}

/** Private examples, reference solutions and config identity do not leave the platform. */
export function publicEvidence(input: unknown) {
  const { scope, trajectory, reply, files, pass_mark, criteria } = parseJudgeMarksRequest({
    ...toJsonObject(input),
    marks: [],
  });
  return {
    scope,
    trajectory,
    reply,
    files,
    pass_mark,
    criteria: criteria.map(({ id, text, weight, required }) => ({ id, text, weight, required })),
  };
}
function toJsonObject(data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new BadRequestException('Missing rubric evidence.');
  return data;
}

export async function verifyOracle(
  gradingUrl: string,
  evidence: unknown,
  marks: JudgeMarksRequest['marks'],
) {
  const request = parseJudgeMarksRequest({ ...toJsonObject(evidence), marks });
  const response = await callInternal('Grading', new URL('/judge-marks', gradingUrl).href, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (response.status === 422)
    throw new BadRequestException(
      'Mark each criterion once. Supply a reason and an exact quote from the assessed output for every mark. Use [] for empty output.',
    );
  if (!response.ok)
    throw new ServiceUnavailableException('The grading service could not verify the marks.');
  return parseRubricResult(await response.json());
}
