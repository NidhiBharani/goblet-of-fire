import type { ServerResponse } from 'node:http';
import { Agent, fetch } from 'undici';
import { z } from 'zod';
import { responseRequest, responseStream, responseBody } from './responses.js';
import type { ReadableStream } from 'node:stream/web';
import type { ProxyQueue } from './proxy-queue.js';
import { classifyError, fault, type Failure } from './failure.js';
import { readStream, readWhole, type Finished } from './reply.js';
import type { Upstream } from './settings.js';

// The gateway owns the silence timer. A shorter HTTP client timeout would mask long overrides.
const dispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

export interface ChatCall {
  /** The body to send. */
  body: Record<string, unknown>;
  /** Names the caller's session, so calls of different attempts are never taken for each other. */
  session: string;
  /** Whether the caller of a stream asked for its token usage. */
  wantsUsage: boolean;
  onUsage?: (result: Finished['result'] | undefined) => void;
  signal: AbortSignal;
}

/** The one address every model is reached through. Each try occupies one request slot through the last response byte. */
export class ProxyLink {
  constructor(
    private readonly queue: ProxyQueue,
    private readonly upstream: Exclude<Upstream, { kind: 'not_set' }>,
    private readonly silenceMs: number,
  ) {}

  /**
   * Makes one try. A streamed reply is yielded event by event, and only a stream yields anything.
   * It throws only when the call's signal aborts.
   */
  async *try(call: ChatCall): AsyncGenerator<string, Finished | Failure> {
    const direct = this.upstream.kind === 'set' && this.upstream.responses;
    let bodyToSend = call.body;
    if (direct) {
      try {
        bodyToSend = responseRequest(call.body);
      } catch (error) {
        if (!(error instanceof z.ZodError)) throw error;
        return {
          kind: 'rejected',
          ending: 'invalid_request',
          status: 400,
          body: JSON.stringify({
            error: { message: 'Unsupported message or tool format for Luna.' },
          }),
        };
      }
    }
    const release = await this.queue.acquire(call.signal);
    const silence = new SilenceLimit(this.silenceMs);
    try {
      const response = await silence.during(
        this.send({ ...call, body: bodyToSend }, silence.signal),
      );
      const { status, headers, body } = response;
      const isStream = headers.get('content-type')?.startsWith('text/event-stream') ?? false;
      if (status === 200 && isStream && body) {
        const chunks = this.readText(body, silence);
        return yield* readStream(
          headers,
          direct ? responseStream(chunks) : chunks,
          call.wantsUsage,
          call.onUsage,
        );
      }
      const text = this.hideKey(await silence.during(response.text()));
      if (status === 200) return readWhole(headers, direct ? responseBody(text) : text);
      return classifyError(status, text, headers.get('retry-after'));
    } catch (error) {
      call.signal.throwIfAborted();
      if (silence.signal.aborted) {
        // Waiting as long again would use up the trial's time.
        return { kind: 'fault', reason: 'it went silent', worthRetrying: false };
      }
      return fault(`it cannot be reached (${codeOf(error)})`);
    } finally {
      release();
    }
  }

  private async send(call: ChatCall, silence: AbortSignal) {
    const { upstream } = this;
    const endpoint =
      upstream.kind === 'set' && upstream.responses ? 'responses' : 'chat/completions';
    return fetch(`${upstream.url}/${endpoint}`, {
      dispatcher,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-session-id': call.session,
        ...(upstream.kind === 'set' && { authorization: `Bearer ${upstream.key}` }),
      },
      body: JSON.stringify(call.body),
      // No other address may be sent the conversation.
      redirect: 'manual',
      signal: AbortSignal.any([call.signal, silence]),
    });
  }

  private async *readText(
    body: ReadableStream<unknown>,
    silence: SilenceLimit,
  ): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await silence.during(reader.read());
        if (done) return;
        if (!(value instanceof Uint8Array)) throw new Error('Invalid proxy response.');
        yield this.hideKey(decoder.decode(value, { stream: true }));
      }
    } finally {
      // A [DONE] event or a cancelled client can end consumption before the socket closes.
      await reader.cancel().catch(() => undefined);
    }
  }

  /** The proxy link has no reason to repeat the key, but an error of its own might. */
  private hideKey(text: string): string {
    return this.upstream.kind === 'set' ? text.replaceAll(this.upstream.key, '[hidden]') : text;
  }
}

/** Aborts when a single wait for the proxy link takes too long. */
class SilenceLimit {
  private readonly controller = new AbortController();

  constructor(private readonly ms: number) {}

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  async during<T>(wait: Promise<T>): Promise<T> {
    const timer = setTimeout(() => {
      this.controller.abort();
    }, this.ms);
    try {
      return await wait;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The error's code and never its message, which can hold what was sent. */
function codeOf(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && 'code' in cause ? String(cause.code) : 'no answer';
}

/** Aborts when the connection closes before the answer is complete. */
export function whenClosed(response: ServerResponse): AbortSignal {
  const controller = new AbortController();
  response.once('close', () => {
    if (!response.writableFinished) controller.abort();
  });
  return controller.signal;
}
