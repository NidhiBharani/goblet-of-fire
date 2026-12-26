import { z } from 'zod';

const base = {
  /** Names the attempt of a trial from here on. */
  attempt: z.string().regex(/^[\w.:-]{1,200}$/),
  /** The attempt's own network, as Docker gives its subnet. The rule is for calls from there. */
  network: z.cidrv4(),
};

/** What `POST /rules` takes. An attempt without internet needs no rule: it cannot come here. */
export const ruleSchema = z.discriminatedUnion('policy', [
  z.strictObject({
    ...base,
    policy: z.literal('limited'),
    allowed_domains: z.array(z.hostname()).nonempty(),
  }),
  z.strictObject({ ...base, policy: z.literal('internet') }),
]);
export type RuleTerms = z.infer<typeof ruleSchema>;

export interface RequestRecord {
  time: string;
  /** The host and port as the trial named them. */
  address: string;
  /** Whether the rule let it through. The site may still not have answered. */
  allowed: boolean;
}

/** What `GET /rules/:attempt/requests` answers. */
export interface RequestsAnswer {
  /** The first requests, in the order they came. */
  requests: RequestRecord[];
  /** How many came after those. */
  left_out: number;
}
