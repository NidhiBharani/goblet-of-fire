import { deleteConflict, roleAnswer } from '@goblet/api/platform';
import { z } from 'zod';

const ANSWER_LIMIT_MS = 10_000;
const settingRefusals = z.array(
  z.object({ setting: z.string(), reason: z.string(), instead: z.string() }),
);
const refusalSchema = z.object({
  inUseBy: roleAnswer.shape.inUseBy,
  dependents: deleteConflict.shape.dependents.optional(),
  refusals: settingRefusals.optional().catch(undefined),
  problems: z
    .array(z.object({ file: z.string(), field: z.string(), message: z.string() }))
    .optional()
    .catch(undefined),
  versionId: z.string().optional().catch(undefined),
  code: z.string().optional().catch(undefined),
  omitted: z.array(z.string()).optional().catch(undefined),
  retryAfter: z.number().optional().catch(undefined),
  /** One reason, or one for each part of what was sent that is wrong. */
  message: z
    .union([z.string(), z.array(z.string()).transform((reasons) => reasons.join('. '))])
    .optional()
    .catch(undefined),
  /** The dependency the API itself could not reach. */
  notReachable: z.string().optional().catch(undefined),
});

/** The API answered, and the answer was no. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    /** What the API says is wrong, in words for the person. */
    message: string,
    readonly notReachable: string | undefined,
    readonly omitted?: string[],
    readonly refusals: z.infer<typeof settingRefusals> = [],
    readonly problems?: { file: string; field: string; message: string }[],
    readonly versionId?: string,
    readonly inUseBy?: z.infer<typeof refusalSchema>['inUseBy'],
    readonly dependents?: z.infer<typeof refusalSchema>['dependents'],
  ) {
    super(message);
  }
}

/** Calls the API and checks what it answers. Throws a `Refusal` when the answer is no. */
export async function callApi<T extends z.ZodType>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: {
    createOnly?: boolean;
    body?: unknown;
    answer: T;
    limitMs?: number;
    showGatewayError?: boolean;
  },
): Promise<z.output<T>> {
  const response = await fetch(`/api${path}`, {
    method,
    signal: AbortSignal.timeout(options.limitMs ?? ANSWER_LIMIT_MS),
    ...(options.body === undefined
      ? {}
      : options.body instanceof FormData
        ? { body: options.body }
        : {
            headers: {
              'content-type': 'application/json',
              ...(options.createOnly && { 'If-None-Match': '*' }),
            },
            body: JSON.stringify(options.body),
          }),
  });
  if (!response.ok) {
    const answer: unknown = await response.json().catch(() => ({}));
    const {
      message,
      notReachable,
      code,
      omitted,
      retryAfter,
      refusals,
      problems,
      versionId,
      inUseBy,
      dependents,
    } = refusalSchema.catch({}).parse(answer);
    // A fault inside the platform has no message for the person.
    const words =
      response.status < 500 ||
      code === 'chats_busy' ||
      notReachable ||
      (response.status === 502 && options.showGatewayError)
        ? message
        : undefined;
    throw new Refusal(
      response.status,
      (words ?? noAnswer) + (retryAfter ? ' Try again in ' + String(retryAfter) + ' seconds.' : ''),
      notReachable,
      code === 'profile_left_out' ? omitted : undefined,
      refusals,
      problems,
      versionId,
      inUseBy,
      dependents,
    );
  }
  const content = await response.text();
  return options.answer.parse(content ? JSON.parse(content) : undefined);
}

const noAnswer = 'The platform did not answer. Try again in a moment.';

/** What to tell the person when a call fails. */
export function reasonOf(error: unknown): string {
  return error instanceof Refusal ? error.message : noAnswer;
}
