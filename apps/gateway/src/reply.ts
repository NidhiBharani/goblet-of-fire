import type { Headers } from 'undici';
import { z } from 'zod';
import type { CallResult } from './attempts.js';
import { classifyError, fault, type Failure } from './failure.js';

/** A whole reply. */
export interface Finished {
  kind: 'finished';
  /** What the caller has not been sent yet: all of it, or the end of a stream. */
  rest: string;
  result: CallResult;
}

const count = z.int().nonnegative().nullish().catch(null);

/** The part of a reply, or of one event of a stream, that the gateway reads. */
const replyPart = z.object({
  model: z.string().min(1).nullish().catch(null),
  choices: z
    .array(z.object({ finish_reason: z.string().nullish() }))
    .nullish()
    .catch(null),
  usage: z
    .object({
      prompt_tokens: count,
      prompt_tokens_details: z.object({ cached_tokens: count }).nullish().catch(null),
      cached_tokens: count,
      cache_read_input_tokens: count,
      completion_tokens: count,
      cost: z.number().nonnegative().nullish().catch(null),
    })
    .nullish()
    .catch(null),
  error: z.unknown().optional(),
});

type ReplyPart = z.infer<typeof replyPart>;

/** Reads a reply that came as one JSON body. */
export function readWhole(headers: Headers, text: string): Finished | Failure {
  const part = parsePart(text);
  if (part?.error) return classifyErrorPart(part.error);
  const summary = new Summary(headers);
  if (part) summary.add(part);
  return summary.isComplete ? summary.finish(text) : fault('it answered with no reply');
}

/**
 * Reads a reply that came as server-sent events and passes each event on as it was. Usage the
 * caller did not ask for is read but not passed on.
 */
export async function* readStream(
  headers: Headers,
  chunks: AsyncIterable<string>,
  callerWantsUsage: boolean,
  onUsage?: (result: CallResult) => void,
): AsyncGenerator<string, Finished | Failure> {
  const summary = new Summary(headers);
  let begun = false;
  for await (const event of splitEvents(chunks)) {
    const data = readData(event);
    if (data === '[DONE]') return summary.finish(event);
    const part = parsePart(data);
    if (part?.error) return classifyErrorPart(part.error);
    if (part) summary.add(part);
    if (part?.usage) onUsage?.(summary.finish('').result);

    const isOnlyUsage = part?.usage && part.choices?.length === 0;
    if (isOnlyUsage && !callerWantsUsage) continue;
    // An event with no data only keeps the connection open. Before the reply begins it is left
    // out, because once anything is passed on the call cannot be made again.
    if (data === '' && !begun) continue;
    begun = true;
    yield event;
  }
  return summary.isComplete ? summary.finish('') : fault('it broke off the reply');
}

/** Gathers what the record of the call needs. */
class Summary {
  private readonly headerModel: string | null;
  private readonly headerCost: number | null;
  private model: string | null = null;
  private usage: ReplyPart['usage'];
  private finishReason: string | undefined;

  constructor(headers: Headers) {
    // LiteLLM repeats the name asked for in the body, and gives the real one in this header.
    this.headerModel = headers.get('x-litellm-model-name') || null;
    const cost = headers.get('x-litellm-response-cost') || undefined;
    this.headerCost = z.coerce.number().nonnegative().safeParse(cost).data ?? null;
  }

  add({ model, usage, choices }: ReplyPart): void {
    this.model ??= model ?? null;
    // Some streams report prompt and completion usage in separate frames.
    if (usage)
      this.usage = {
        ...this.usage,
        ...Object.fromEntries(Object.entries(usage).filter(([, value]) => value != null)),
      };
    this.finishReason ??=
      choices?.find(({ finish_reason }) => finish_reason)?.finish_reason ?? undefined;
  }

  get isComplete(): boolean {
    return this.finishReason !== undefined;
  }

  finish(rest: string): Finished {
    const refused = this.finishReason === 'content_filter' || this.finishReason === 'refusal';
    const input = this.usage?.prompt_tokens;
    const cached =
      this.usage?.prompt_tokens_details?.cached_tokens ??
      this.usage?.cached_tokens ??
      this.usage?.cache_read_input_tokens;
    const result: CallResult = {
      ...(cached != null && input != null && cached <= input && { cached_input_tokens: cached }),
      ending: refused ? 'refused_by_model' : 'answered',
      real_model: this.headerModel ?? this.model,
      input_tokens: this.usage?.prompt_tokens ?? null,
      output_tokens: this.usage?.completion_tokens ?? null,
      cost_usd: this.usage?.cost ?? this.headerCost,
    };
    return { kind: 'finished', rest, result };
  }
}

/** An error inside a reply whose status was already sent as 200. Its code is often the status. */
function classifyErrorPart(error: unknown): Failure {
  const status = z.object({ code: z.coerce.number().int() }).safeParse(error).data?.code ?? 500;
  return classifyError(status, JSON.stringify({ error }), null);
}

function parsePart(text: string): ReplyPart | undefined {
  try {
    return replyPart.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

/** Cuts a stream into events, each with the blank line that ends it. */
export async function* splitEvents(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let pending = '';
  for await (const chunk of chunks) {
    const events = (pending + chunk).split(/(?<=\n\r?\n)/);
    pending = /\n\r?\n$/.test(events.at(-1) ?? '') ? '' : (events.pop() ?? '');
    yield* events;
  }
  if (pending.trim() !== '') yield pending;
}

export function readData(event: string): string {
  return event
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .join('\n');
}
