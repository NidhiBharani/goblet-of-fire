import { z } from 'zod';

const text = z.string().trim().min(1);
const quote = z.strictObject({ file: text.nullable().default(null), words: text });
const finding = z.strictObject({
  check: z.enum(['prompt', 'scoring', 'alignment']),
  reason: text,
  suggestion: z.strictObject({
    part: z.enum(['question', 'reasoning', 'answer', 'checks', 'criteria']),
    old: z.string(),
    new: z.string(),
  }),
});

/** The authenticated reviewer can decide, or leave feedback without changing the version. */
export const oracleReviewInput = z.strictObject({
  action: z
    .enum(['feedback', 'accept', 'request_changes'])
    .default('feedback')
    .describe(
      'Choose one of the returned actions. Accept and request_changes are final review decisions.',
    ),
  keep: z
    .array(z.strictObject({ findingId: z.guid(), reason: text }))
    .optional()
    .describe(
      'For an assigned review, identify earlier findings that do not require changes and explain why.',
    ),
  contentHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .describe('Required for private drafts. Copy contentHash from the task read.'),
  prompt: text.describe('Clarity and feasibility of the instructions.'),
  scoring: text.describe('Precision of the checks, criteria and pass/fail examples.'),
  alignment: text.describe('How well the checks and criteria cover the requests.'),
  requests: z
    .array(quote)
    .describe('Quote each request verbatim. Use null for a prompt or the exact file path.'),
  links: z
    .array(quote.extend({ kind: z.enum(['criterion', 'check']), id: text }))
    .describe('Connect each target to its request using the exact target id and quote.'),
  findings: z
    .array(finding)
    .describe('List problems with exact suggested edits. Use [] if there are no issues.'),
});
