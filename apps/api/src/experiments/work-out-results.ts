import {
  parseComparisonResult,
  type ComparisonRequest,
  type ComparisonResult,
} from '@goblet/contracts';
import { PlatformFault, postInternal } from '../orchestrator/internal-call.js';

/** Resampling many trials takes longer than any other call to the grading service. */
const ANSWER_LIMIT_MS = 5 * 60_000;

/** The two stored forms of a comparison, checked against the contract. */
export function readForms(stored: { countedAsFailures: unknown; leftOut: unknown }) {
  return {
    countedAsFailures: parseComparisonResult(stored.countedAsFailures),
    leftOut: parseComparisonResult(stored.leftOut),
  };
}

/** Both forms use exactly the same trials and seed (ADR-0011). */
export async function workOutResults(
  gradingUrl: string,
  request: Omit<ComparisonRequest, 'awaiting_diagnosis'>,
) {
  const countedAsFailures = await compare({
    ...request,
    awaiting_diagnosis: 'count_as_failures',
  });
  const leftOut = await compare({ ...request, awaiting_diagnosis: 'leave_out' });
  const trials = request.tasks.flatMap(({ baseline, configs }) => [
    ...baseline,
    ...configs.flatMap((config) => config.trials),
  ]);
  return {
    awaitingDiagnosis: trials.filter(({ result }) => result === 'awaiting_diagnosis').length,
    countedAsFailures,
    leftOut,
  };

  async function compare(request: ComparisonRequest): Promise<ComparisonResult> {
    const address = new URL('/compare', gradingUrl).href;
    const answer = await postInternal('The grading service', address, request, ANSWER_LIMIT_MS);
    if (!answer.ok) {
      const status = String(answer.status);
      throw new PlatformFault(`The grading service refused a call, with status ${status}.`);
    }
    return parseComparisonResult(await answer.json());
  }
}
