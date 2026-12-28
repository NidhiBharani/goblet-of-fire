import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';

const eventStream = { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' };

/** One finished reply, in the parts the OpenAI chat API gives it. */
export interface Completion {
  model: string;
  content: string | null;
  reasoning: string | undefined;
  toolCalls: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  finishReason: 'stop' | 'tool_calls' | 'content_filter';
  usage: { prompt_tokens: number; completion_tokens: number };
  /** Reported as LiteLLM does: in a header, because the body repeats the name asked for. */
  realModel: string | undefined;
  costUsd: number | undefined;
}

/** Sends the reply as one JSON body. */
export function sendWhole(response: ServerResponse, completion: Completion): void {
  const { content, reasoning, toolCalls, finishReason } = completion;
  const message = {
    role: 'assistant',
    content,
    // The name LiteLLM gives it, whatever the provider's own is.
    ...(reasoning !== undefined && { reasoning_content: reasoning }),
    ...(toolCalls.length > 0 && { tool_calls: toolCalls }),
  };
  const body = {
    ...header(completion, 'chat.completion'),
    choices: [{ index: 0, message, finish_reason: finishReason }],
    usage: withTotal(completion.usage),
  };
  const { costUsd } = completion;
  const cost = costUsd !== undefined && { 'x-litellm-response-cost': String(costUsd) };
  sendJson(response, 200, body, { ...realModelHeader(completion), ...cost });
}

/** Sends the reply as server-sent events. Usage goes in a last event, when the caller asked. */
export function sendStream(
  response: ServerResponse,
  completion: Completion,
  includeUsage: boolean,
): void {
  const { content, reasoning, toolCalls, finishReason } = completion;
  const shared = header(completion, 'chat.completion.chunk');
  const send = (part: object) => {
    response.write(`data: ${JSON.stringify({ ...shared, ...part })}\n\n`);
  };
  const sendDelta = (delta: object, finish: string | null = null) => {
    send({ choices: [{ index: 0, delta, finish_reason: finish }] });
  };

  response.writeHead(200, { ...eventStream, ...realModelHeader(completion) });
  sendDelta({ role: 'assistant', content: content === null ? null : '' });
  if (reasoning !== undefined) sendDelta({ reasoning_content: reasoning });
  if (content !== null) sendDelta({ content });
  for (const [index, call] of toolCalls.entries()) {
    // The name comes first and the arguments after it, as a model writes them.
    const named = { ...call, function: { name: call.function.name, arguments: '' } };
    sendDelta({ tool_calls: [{ index, ...named }] });
    sendDelta({ tool_calls: [{ index, function: { arguments: call.function.arguments } }] });
  }
  sendDelta({}, finishReason);
  if (includeUsage) {
    // The headers have left before the cost is known, so a stream reports it with its usage.
    const { usage, costUsd: cost } = completion;
    send({ choices: [], usage: { ...withTotal(usage), ...(cost !== undefined && { cost }) } });
  }
  response.end('data: [DONE]\n\n');
}

/** Starts a streamed reply and drops the connection part way through it. */
export function sendPart(response: ServerResponse, model: string): void {
  const choices = [{ index: 0, delta: { role: 'assistant', content: 'The' }, finish_reason: null }];
  const part = { ...header({ model }, 'chat.completion.chunk'), choices };
  response.writeHead(200, eventStream);
  response.write(`data: ${JSON.stringify(part)}\n\n`, () => response.destroy());
}

export interface ApiError {
  message: string;
  type: string;
  param: string | null;
  code: string | null;
}

export function sendError(
  response: ServerResponse,
  status: number,
  error: ApiError,
  headers: Record<string, string> = {},
): void {
  sendJson(response, status, { error }, headers);
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: object,
  headers: Record<string, string> = {},
): void {
  response
    .writeHead(status, { 'content-type': 'application/json', ...headers })
    .end(JSON.stringify(body));
}

function header({ model }: Pick<Completion, 'model'>, object: string) {
  const created = Math.floor(Date.now() / 1000);
  return { id: `chatcmpl-${randomUUID()}`, object, created, model };
}

function realModelHeader({ realModel }: Completion): Record<string, string> {
  return realModel === undefined ? {} : { 'x-litellm-model-name': realModel };
}

function withTotal(usage: Completion['usage']) {
  return { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens };
}
