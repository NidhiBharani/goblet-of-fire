import type { ModelCall, Settings } from '@goblet/contracts';
import { z } from 'zod';

const settings = z.strictObject({
  model: z.string().min(1),
  temperature: z.number().nonnegative().nullable(),
  thinking_effort: z.string().min(1).nullable(),
  max_output_tokens: z.int().positive().nullable(),
}) satisfies z.ZodType<Settings>;

/** What `POST /attempts` takes: the terms one attempt of a trial runs on. */
export const termsSchema = z.strictObject({
  /** Names the attempt from here on. A retried trial needs a new one, with its own budgets. */
  attempt: z.string().regex(/^[\w.:-]{1,200}$/),
  /** The attempt's own network, as Docker gives its subnet. The token works from nowhere else. */
  network: z.union([z.cidrv4(), z.cidrv6()]),
  settings,
  step_budget: z.int().positive(),
  token_budget: z.int().positive(),
});

export type Terms = z.infer<typeof termsSchema>;

/** What `GET /attempts/:attempt` answers, while the attempt runs and after. */
export interface AttemptRecord {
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
