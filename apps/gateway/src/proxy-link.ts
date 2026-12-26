import { classifyError, fault, type Failure } from './failure.js';
import { readStream, readWhole, type Finished } from './reply.js';
import type { Upstream } from './settings.js';

export interface ChatCall {
  /** The body to send. */
  body: Record<string, unknown>;
  /** Names the caller's session, so calls of different attempts are never taken for each other. */
  session: string;
  /** Whether the caller of a stream asked for its token usage. */
  wantsUsage: boolean;
  signal: AbortSignal;
}

/** The one address every model is reached through. It makes single tries and never waits. */
export class ProxyLink {
  constructor(
    private readonly upstream: Exclude<Upstream, { kind: 'not_set' }>,
    private readonly silenceMs: number,
  ) {}

  /**
   * Makes one try. A streamed reply is yielded event by event, and only a stream yields anything.
   * It throws only when the call's signal aborts.
   */
  async *try(call: ChatCall): AsyncGenerator<string, Finished | Failure> {
    const silence = new SilenceLimit(this.silenceMs);
    try {
      const response = await silence.during(this.send(call, silence.signal));
      const { status, headers, body } = response;
      const isStream = headers.get('content-type')?.startsWith('text/event-stream') ?? false;
      if (status === 200 && isStream && body) {
        return yield* readStream(headers, this.readText(body, silence), call.wantsUsage);
      }
      const text = this.hideKey(await silence.during(response.text()));
      if (status === 200) return readWhole(headers, text);
      return classifyError(status, text, headers.get('retry-after'));
    } catch (error) {
      call.signal.throwIfAborted();
      if (silence.signal.aborted) {
        // Waiting as long again would use up the trial's time.
        return { kind: 'fault', reason: 'it went silent', worthRetrying: false };
      }
      return fault(`it cannot be reached (${codeOf(error)})`);
    }
  }

  private async send(call: ChatCall, silence: AbortSignal): Promise<Response> {
    const { upstream } = this;
    return fetch(`${upstream.url}/chat/completions`, {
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
    body: ReadableStream<Uint8Array>,
    silence: SilenceLimit,
  ): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await silence.during(reader.read());
      if (done) return;
      yield this.hideKey(decoder.decode(value, { stream: true }));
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
