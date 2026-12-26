import { setTimeout } from 'node:timers/promises';

/**
 * One of the platform's own services did not do what is needed. It says nothing about the agent, so
 * an attempt it ends is not scored. The grading service is the exception: only the grading is tried
 * again, and a trial that gets no grade awaits a diagnosis (ADR-0011). The message is shown to
 * people when it is the reason of an attempt.
 */
export class PlatformFault extends Error {}

const TRIES = 3;
const ANSWER_LIMIT_MS = 60_000;

/**
 * Calls one of the platform's own services. It tries again when there is no answer, unless the call
 * makes something and could then make it twice. The caller reads the status.
 */
export async function callInternal(
  service: string,
  url: string,
  init: RequestInit & { method: string },
): Promise<Response> {
  const tries = init.method === 'POST' ? 1 : TRIES;
  for (let made = 1; ; made += 1) {
    try {
      return await fetch(url, { signal: AbortSignal.timeout(ANSWER_LIMIT_MS), ...init });
    } catch (error) {
      if (made < tries) {
        await setTimeout(500);
        continue;
      }
      const reason = error instanceof Error ? (error.cause ?? error) : error;
      throw new PlatformFault(`${service} did not answer: ${String(reason)}`, { cause: error });
    }
  }
}
