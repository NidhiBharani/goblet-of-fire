import type { TrialTerms } from '../trials/trial.schema.js';

const GIB = 1024 ** 3;

/** What the terms of a trial mean for the container of each of its attempts. */
export interface AttemptLimits {
  timeLimitSeconds: number;
  processors: number;
  memoryBytes: number;
  /** For the workspace and the harness home together, the only places a trial can write. */
  diskBytes: number;
}

export function limitsUnder(terms: TrialTerms): AttemptLimits {
  return {
    timeLimitSeconds: Math.ceil(terms.timeLimitMinutes * 60),
    processors: terms.processors,
    memoryBytes: Math.floor(terms.memoryGb * GIB),
    diskBytes: Math.floor(terms.diskGb * GIB),
  };
}
