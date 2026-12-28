import type { TrialTerms } from '../trials/trial.schema.js';
import { limitsSchema } from './task.schema.js';

export function taskTerms(terms: TrialTerms, limits: unknown): TrialTerms {
  const { minutes, memoryGb } = limitsSchema.parse(limits);
  return {
    ...terms,
    timeLimitMinutes: Math.min(terms.timeLimitMinutes, minutes ?? Infinity),
    memoryGb: Math.min(terms.memoryGb, memoryGb ?? Infinity),
  };
}
