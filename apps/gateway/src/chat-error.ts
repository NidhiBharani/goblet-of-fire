import type { ServerResponse } from 'node:http';
import type { Terms } from './attempts.schema.js';

/** An answer of the gateway's own, in the form an OpenAI-compatible provider gives an error. */
export interface ChatError {
  status: number;
  type: 'authentication_error' | 'invalid_request_error' | 'budget_error' | 'provider_error';
  code: string;
  message: string;
}

export const invalidToken: ChatError = {
  status: 401,
  type: 'authentication_error',
  code: 'invalid_trial_token',
  message: 'The trial token is missing, unknown or revoked, or belongs to another trial.',
};

export function invalidRequest(message: string): ChatError {
  return { status: 400, type: 'invalid_request_error', code: 'invalid_request', message };
}

// The words matter: a harness must not take this for a passed context limit, and shorten the
// conversation, or for an error that goes away.
export function budgetReached(
  budget: 'steps' | 'tokens',
  terms: Pick<Terms, 'step_budget' | 'token_budget'>,
): ChatError {
  const [code, message] =
    budget === 'steps'
      ? ['step_budget_reached', `step budget of ${String(terms.step_budget)} model calls`]
      : ['token_budget_reached', `token budget of ${String(terms.token_budget)}`];
  return {
    status: 403,
    type: 'budget_error',
    code,
    message: `The trial has used up its ${message}. No more model calls are made for it.`,
  };
}

export const providerFault: ChatError = {
  status: 502,
  type: 'provider_error',
  code: 'provider_fault',
  message: 'The model could not be reached, for a reason that is not in the request.',
};

export const proxyLinkNotSet: ChatError = {
  status: 503,
  type: 'provider_error',
  code: 'proxy_link_not_set',
  message:
    'Live model calls require explicit approval. Check ALLOW_LIVE_MODEL_CALLS and the model credentials (OPENAI_API_KEY or PROXY_LINK_URL and PROXY_LINK_KEY).',
};

export function errorBody({ message, type, code }: ChatError): string {
  return JSON.stringify({ error: { message, type, param: null, code } });
}

export function sendError(response: ServerResponse, error: ChatError): void {
  // The gateway has already tried again where that could help. OpenAI's client libraries read this
  // header and do not.
  const headers = { 'content-type': 'application/json', 'x-should-retry': 'false' };
  response.writeHead(error.status, headers).end(errorBody(error));
}
