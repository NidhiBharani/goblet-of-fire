import { request, type IncomingMessage } from 'node:http';
import { text as readText } from 'node:stream/consumers';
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

/** Sends JSON to one of the platform's own services, once. The caller reads the status. */
export function postInternal(
  service: string,
  url: string,
  body: object,
  limitMs = ANSWER_LIMIT_MS,
): Promise<Response> {
  return callInternal(service, url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(limitMs),
  });
}

/**
 * Sends JSON to one of the platform's own services and reads the JSON it answers, however long that
 * takes up to the limit. `fetch` gives up after 5 minutes without an answer, whatever it is told.
 */
export async function postForLong(
  service: string,
  url: string,
  body: object,
  limitMs: number,
): Promise<unknown> {
  try {
    const sent = request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(limitMs),
    });
    sent.end(JSON.stringify(body));
    // An error after the answer has begun reaches whoever reads the answer.
    const answer = await new Promise<IncomingMessage>((resolve, reject) => {
      sent.once('response', resolve).on('error', reject);
    });
    const text = await readText(answer);
    if (answer.statusCode !== 200 && answer.statusCode !== 201)
      throw new Error(`status ${String(answer.statusCode)}`);
    return JSON.parse(text);
  } catch (error) {
    throw new PlatformFault(`${service} gave no answer: ${String(error)}`, { cause: error });
  }
}
