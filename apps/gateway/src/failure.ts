import type { ModelCall } from '@goblet/contracts';

/** Why a try brought back no complete reply. */
export type Failure =
  /** The request itself was the reason, so making it again would change nothing. */
  | {
      kind: 'rejected';
      ending: Extract<
        ModelCall['ending'],
        'refused_by_model' | 'context_limit_passed' | 'invalid_request'
      >;
      status: number;
      /** The proxy link's own error, for the caller. */
      body: string;
    }
  | { kind: 'rate_limited'; retryAfterMs: number }
  /** Nothing to do with the request. */
  | { kind: 'fault'; reason: string; worthRetrying: boolean };

export function fault(reason: string): Failure {
  return { kind: 'fault', reason, worthRetrying: true };
}

// The proxy link runs LiteLLM, which gives some errors a code and names others only in the message.
// docs/reference/proxy-link.md has the sources.
const contextLimit =
  /context_length_exceeded|ContextWindowExceededError|maximum context (length|limit)|prompt is too long/i;
const againstRules =
  /content_policy_violation|ContentPolicyViolationError|"code":\s*"content_filter"/i;
/** Errors about the platform's own account and model names, sent with the status of a bad request. */
const platformsOwn = /budget_exceeded|Invalid model name/i;
const badRequest = [400, 413, 415, 422];

/** Sorts an error the proxy link answered with. */
export function classifyError(status: number, body: string, retryAfter: string | null): Failure {
  if (status === 429) return { kind: 'rate_limited', retryAfterMs: readRetryAfter(retryAfter) };
  if (contextLimit.test(body)) return rejected('context_limit_passed');
  if (againstRules.test(body)) return rejected('refused_by_model');
  if (badRequest.includes(status) && !platformsOwn.test(body)) return rejected('invalid_request');
  return fault(`it answered ${String(status)}`);

  function rejected(ending: Extract<Failure, { kind: 'rejected' }>['ending']): Failure {
    return { kind: 'rejected', ending, status, body };
  }
}

/** The header holds seconds or a date. Without one the wait is 0, and the caller chooses its own. */
function readRetryAfter(header: string | null): number {
  if (header === null) return 0;
  const seconds = Number(header);
  const ms = Number.isNaN(seconds) ? Date.parse(header) - Date.now() : seconds * 1000;
  return ms > 0 ? ms : 0;
}
