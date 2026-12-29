import { controlLink } from '../models/proxy-link.js';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings as ApiSettings } from '../settings.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  parseTraceEvent,
  type TaskStepInput,
  type ModelCall,
  type Settings,
} from '@goblet/contracts';
import { z } from 'zod';
import { callInternal, PlatformFault } from './internal-call.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';

const modelCall = z.unknown().transform((value, context): ModelCall => {
  const event = parseTraceEvent(value);
  if (event.type === 'model_call') return event;
  context.addIssue('Not a model call');
  return z.NEVER;
});

/** The part of an attempt's record the orchestrator reads (apps/gateway/README.md). */
const recordAnswer = z.object({
  replyId: z.guid().optional(),
  steps: z.number(),
  task_step: z
    .object({
      position: z.int().positive(),
      started_at: z.number(),
      waited_ms: z.number(),
      over_budget: z.boolean(),
    })
    .optional(),
  rate_limit_wait_ms: z.number(),
  over_budget: z.enum(['steps', 'tokens']).nullable(),
  provider_fault: z.enum(['proxy_link_not_set', 'proxy_link_failed']).nullable(),
  stopped_by_model: z.enum(['model_refused', 'out_of_context']).nullable(),
  calls: z.array(modelCall),
});
export type AttemptRecord = z.infer<typeof recordAnswer>;

export interface Terms {
  attempt: string;
  replyId?: string;
  /** The subnet of the attempt's own network. */
  network: string;
  settings: Settings;
  thinking_param: string;
  timeout_seconds: number | null;
  step_budget: number;
  token_budget: number;
}

/** The model gateway's control interface. Any call can throw a `PlatformFault`. */
@Injectable()
export class ModelGateway {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly api: ApiSettings,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly settings: OrchestratorSettings,
  ) {}

  /** Issues the attempt's token. */
  async issue(terms: Terms): Promise<string> {
    const answer = await this.call('POST', '/attempts', { ...terms, link: await this.link() });
    if (!answer.ok) throw refused(answer);
    return z.object({ trial_token: z.string() }).parse(await answer.json()).trial_token;
  }

  async advance(id: string, { position, step_budget, token_budget }: TaskStepInput) {
    const response = await this.call('POST', '/attempts/' + id + '/task-steps', {
      position,
      step_budget: step_budget ?? null,
      token_budget: token_budget ?? null,
    });
    if (!response.ok) throw refused(response);
  }

  async read(attemptId: string): Promise<AttemptRecord> {
    return readRecord(await this.call('GET', `/attempts/${attemptId}`));
  }

  /** Makes the token useless and returns the final record. It can be repeated. */
  async revoke(attemptId: string): Promise<AttemptRecord> {
    return readRecord(await this.call('DELETE', `/attempts/${attemptId}/token`));
  }

  /** A chat may have ended before a token was issued, or the gateway may have restarted. */
  async recoverChat(id: string) {
    const response = await this.call('DELETE', `/attempts/${id}/token`);
    return response.status === 404 ? null : readRecord(response);
  }

  /** Removes the token and the record. One that is already gone is no error. */
  async forget(attemptId: string): Promise<void> {
    const answer = await this.call('DELETE', `/attempts/${attemptId}`);
    if (!answer.ok) throw refused(answer);
  }

  /** The names of the models that a call waits on a rate limit of now. */
  async rateLimitedModels(): Promise<string[]> {
    const answer = await this.call('GET', '/rate-limits');
    if (!answer.ok) throw refused(answer);
    return z.object({ models: z.array(z.string()) }).parse(await answer.json()).models;
  }

  async proxyAnswers(): Promise<boolean> {
    const answer = await this.call('POST', '/status/proxy-link', { link: await this.link() });
    if (!answer.ok) throw refused(answer);
    return z.object({ reachable: z.boolean() }).parse(await answer.json()).reachable;
  }

  /** The proxy link in force. One saved in Setup replaces that of the environment. */
  private async link() {
    return controlLink(this.database, this.api).catch(() => {
      throw new PlatformFault('Check SECRETS_KEY for the saved proxy link.');
    });
  }

  private async call(method: string, path: string, body?: object): Promise<Response> {
    return callInternal('The model gateway', `${this.settings.gatewayControlUrl}${path}`, {
      method,
      ...(body && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  }
}

async function readRecord(answer: Response): Promise<AttemptRecord> {
  if (answer.status === 404) {
    // It keeps records in memory only, so this one's calls and budgets are lost.
    throw new PlatformFault('The model gateway started again while the trial ran.');
  }
  if (!answer.ok) throw refused(answer);
  return recordAnswer.parse(await answer.json());
}

function refused({ status }: Response): PlatformFault {
  return new PlatformFault(`The model gateway refused a call, with status ${String(status)}.`);
}
