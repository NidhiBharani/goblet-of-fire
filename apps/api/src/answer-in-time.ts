import { setTimeout } from 'node:timers/promises';

/** How long a dependency gets to answer before it counts as not reachable. */
export const ANSWER_LIMIT_MS = 2_000;

/** A dependency that accepts a connection and then says nothing is not reachable either. */
export async function answerInTime<T>(answer: Promise<T>): Promise<T> {
  const limit = new AbortController();
  try {
    return await Promise.race([
      answer,
      setTimeout(ANSWER_LIMIT_MS, undefined, { signal: limit.signal }).then(() => {
        throw new Error(`no answer in ${String(ANSWER_LIMIT_MS)} ms`);
      }),
    ]);
  } finally {
    limit.abort();
  }
}
