import { ProxyQueue } from './proxy-queue.js';
import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { noReply, type Attempt, type CallResult, type OpenCall } from './attempts.js';
import {
  budgetReached,
  errorBody,
  invalidToken,
  providerFault,
  proxyLinkNotSet,
  sendError,
} from './chat-error.js';
import type { Failure } from './failure.js';
import { applySettings } from './issued-settings.js';
import { ProxyLink, whenClosed, type ChatCall } from './proxy-link.js';
import { RateLimits } from './rate-limits.js';
import type { Finished } from './reply.js';
import { requestLimits, modelUpstream, SETTINGS, type Settings } from './settings.js';

/** The part of a chat request the gateway reads. The rest goes on as it is. */
export const chatRequest = z.looseObject({
  messages: z.array(z.unknown()).min(1),
  stream: z.boolean().nullish(),
  stream_options: z.looseObject({ include_usage: z.boolean().nullish() }).nullish(),
});

type ChatRequest = z.infer<typeof chatRequest>;

/** How a call ends once there is no more trying. */
type Outcome = Finished | Exclude<Failure, { kind: 'rate_limited' }>;

/** No wait for a retry grows past this. */
const LONGEST_BACKOFF_MS = 30_000;

/** Makes the model calls of admitted attempts: within their budgets, retried and recorded. */
@Injectable()
export class ModelCalls {
  private readonly logger = new Logger(ModelCalls.name);

  constructor(
    @Inject(ProxyQueue) private readonly queue: ProxyQueue,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(RateLimits) private readonly rateLimits: RateLimits,
  ) {}

  /** Answers the caller, and records the call before the caller has the whole answer. */
  async answer(attempt: Attempt, request: ChatRequest, response: ServerResponse): Promise<void> {
    const call = attempt.beginCall();
    if ('overBudget' in call) {
      sendError(response, budgetReached(call.overBudget, attempt.effectiveBudgets));
      return;
    }
    const end = (result: CallResult) => {
      attempt.endCall(call, result);
    };
    const upstream = modelUpstream(this.settings, attempt.terms.settings.model, attempt.terms.link);
    if (upstream.kind === 'not_set') {
      attempt.endCall(call, noReply('provider_fault'), 'proxy_link_not_set');
      sendError(response, proxyLinkNotSet);
      return;
    }

    const signal = AbortSignal.any([attempt.revoked, whenClosed(response)]);
    // Preserve usage already reported before a disconnect or a broken terminal frame.
    let metered: CallResult | undefined;
    const chatCall = {
      onUsage: (result: CallResult | undefined) => {
        metered = result;
      },
      body: prepareBody(request, attempt, call),
      session: attempt.terms.attempt,
      wantsUsage: request.stream_options?.include_usage ?? false,
      signal,
    };
    const limits = requestLimits(this.settings, attempt.terms.link, attempt.terms.timeout_seconds);
    this.queue.configure(limits.concurrency, limits.revision);
    let outcome: Outcome;
    try {
      outcome = await this.tryUntilDone(
        new ProxyLink(this.queue, upstream, limits.silenceMs),
        limits,
        chatCall,
        call,
        response,
      );
    } catch (error) {
      end({
        ...(metered ?? noReply('provider_fault')),
        ending: signal.aborted ? 'cancelled' : 'provider_fault',
      });
      if (!signal.aborted) throw error;
      // The caller is gone, or its token was revoked while it waited.
      if (response.headersSent) response.destroy();
      else sendError(response, invalidToken);
      return;
    }
    end(
      outcome.kind === 'finished'
        ? outcome.result
        : { ...(metered ?? noReply('provider_fault')), ending: endingOf(outcome) },
    );
    if (outcome.kind === 'fault') {
      this.logger.warn(`${attempt.terms.attempt}: no reply from the proxy link, ${outcome.reason}`);
    }
    finish(response, outcome);
  }

  /** Tries until there is a reply or no more use in trying. Streamed parts go straight on. */
  private async tryUntilDone(
    proxyLink: ProxyLink,
    limits: ReturnType<typeof requestLimits>,
    chatCall: ChatCall,
    call: OpenCall,
    response: ServerResponse,
  ): Promise<Outcome> {
    const { retries, rateLimitWaitMs, retryWaitMs } = limits;
    const backoff = (earlier: number) => Math.min(retryWaitMs * 2 ** earlier, LONGEST_BACKOFF_MS);
    let faults = 0;
    let rateLimits = 0;
    for (;;) {
      chatCall.onUsage?.(undefined);
      const reply = proxyLink.try(chatCall);
      try {
        let part = await reply.next();
        if (!part.done) {
          response.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
          });
        }
        while (!part.done) {
          if (!response.write(part.value))
            await once(response, 'drain', { signal: chatCall.signal });
          part = await reply.next();
        }

        const outcome = part.value;
        // The caller has part of this reply, so another try could not be joined to it.
        const canRetry = !response.headersSent;
        if (outcome.kind === 'rate_limited') {
          const wait = Math.max(outcome.retryAfterMs, backoff(rateLimits));
          if (!canRetry || call.rateLimitWaitMs + wait > rateLimitWaitMs) {
            return { kind: 'fault', reason: 'its rate limit did not clear', worthRetrying: false };
          }
          rateLimits += 1;
          this.rateLimits.waits(call.settings.model, wait);
          await call.waitOnRateLimit(wait, chatCall.signal);
        } else if (outcome.kind === 'fault' && outcome.worthRetrying && canRetry) {
          if (faults === retries) return outcome;
          await call.waitToRetry(backoff(faults), chatCall.signal);
          faults += 1;
        } else {
          return outcome;
        }
      } finally {
        await reply.return({ kind: 'fault', reason: 'caller disconnected', worthRetrying: false });
      }
    }
  }
}

function prepareBody(
  request: ChatRequest,
  attempt: Attempt,
  call: OpenCall,
): Record<string, unknown> {
  const { settings, thinking_param } = attempt.terms;
  const body = applySettings(request, settings, thinking_param);
  // Record the outbound request after overrides and stripping caller-supplied settings.
  call.settings = {
    model: body.model,
    temperature: body.temperature ?? null,
    max_output_tokens: body.max_tokens ?? null,
    thinking_effort: z.string().nullish().parse(Reflect.get(body, thinking_param)) ?? null,
  };
  if (!request.stream) return body;
  // A stream reports its tokens only when asked to, and the budget has to count them.
  return { ...body, stream_options: { ...request.stream_options, include_usage: true } };
}

function endingOf(failure: Exclude<Outcome, Finished>): CallResult['ending'] {
  return failure.kind === 'rejected' ? failure.ending : 'provider_fault';
}

function finish(response: ServerResponse, outcome: Outcome): void {
  if (response.headersSent) {
    // A stream has only its events left to say that something went wrong.
    if (outcome.kind === 'finished') response.end(outcome.rest);
    else if (outcome.kind === 'rejected') response.end(`data: ${outcome.body}\n\n`);
    else response.end(`data: ${errorBody(providerFault)}\n\n`);
    return;
  }
  if (outcome.kind === 'fault') {
    sendError(response, providerFault);
    return;
  }
  const [status, body] =
    outcome.kind === 'finished' ? [200, outcome.rest] : [outcome.status, outcome.body];
  response.writeHead(status, { 'content-type': 'application/json' }).end(body);
}
