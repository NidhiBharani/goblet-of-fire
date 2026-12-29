import { linkSchema } from './settings.js';
import { isSettings, type ModelCall, type Settings } from '@goblet/contracts';
import { z } from 'zod';

/** What `POST /attempts` takes: the terms one attempt of a trial runs on. */
export const termsSchema = z.strictObject({
  /** Names the attempt from here on. A retried trial needs a new one, with its own budgets. */
  attempt: z.string().regex(/^[\w.:-]{1,200}$/),
  /** A chat uses one network for successive replies. */
  replyId: z.guid().optional(),
  /** The attempt's own network, as Docker gives its subnet. The token works from nowhere else. */
  network: z.union([z.cidrv4(), z.cidrv6()]),
  settings: z.custom<Settings>(isSettings, 'Not valid Settings'),
  link: linkSchema.optional(),
  timeout_seconds: z.int().positive().max(2_000_000).nullish(),
  thinking_param: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
    .refine(
      (name) =>
        ![
          'model',
          'messages',
          'temperature',
          'max_tokens',
          'stream',
          'api_key',
          'api_base',
          'base_url',
        ].includes(name),
    )
    .default('reasoning_effort'),
  step_budget: z.int().positive(),
  token_budget: z.int().positive(),
});

export type Terms = z.infer<typeof termsSchema>;

/** Only the orchestrator can advance the TaskStep on the control network. */
export const taskStepSchema = z.strictObject({
  position: z.int().positive(),
  step_budget: z.int().positive().nullable(),
  token_budget: z.int().positive().nullable(),
});
export type TaskStepLimits = z.infer<typeof taskStepSchema>;

/** What `GET /attempts/:attempt` answers, while the attempt runs and after. */
export interface AttemptRecord {
  replyId?: string;
  task_step?: { position: number; started_at: number; waited_ms: number; over_budget: boolean };
  /** Model calls made. One refused over a budget is not made. */
  steps: number;
  tokens: number;
  /** The time in which at least one call waited on a rate limit, up to this moment. */
  rate_limit_wait_ms: number;
  /** The first budget the attempt passed. */
  over_budget: 'steps' | 'tokens' | null;
  /** Why a call ended in a provider fault, once any did. */
  provider_fault: 'proxy_link_not_set' | 'proxy_link_failed' | null;
  /** Set while the attempt's last model call is one the model refused, or did not fit its context. */
  stopped_by_model: 'model_refused' | 'out_of_context' | null;
  /** The calls that have ended, in the order they ended. */
  calls: ModelCall[];
}
