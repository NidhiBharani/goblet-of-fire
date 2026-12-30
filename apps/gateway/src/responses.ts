import { z } from 'zod';
import { readData, splitEvents } from './reply.js';

const fn = z.object({ name: z.string(), arguments: z.string() });
const message = z.object({
  role: z.enum(['user', 'system', 'developer', 'assistant', 'tool']),
  content: z
    .union([z.string(), z.array(z.object({ type: z.literal('text'), text: z.string() }))])
    .nullish(),
  tool_calls: z.array(z.object({ id: z.string(), function: fn })).nullish(),
  tool_call_id: z.string().optional(),
});
const tool = z.object({
  type: z.literal('function'),
  function: z.object({
    name: z.string(),
    description: z.string().optional(),
    parameters: z.json().optional(),
    strict: z.boolean().nullish(),
  }),
});
const format = z.object({
  type: z.string(),
  json_schema: z.record(z.string(), z.json()).optional(),
});
const choice = z.union([
  z.enum(['auto', 'none', 'required']),
  z.object({ function: z.object({ name: z.string() }) }),
]);

/** Only local function tools and transcript items can cross this boundary. A caller
 * cannot select hosted tools, another response, storage or an upstream address. */
export function responseRequest(body: Record<string, unknown>) {
  const input: object[] = [];
  for (const m of message.array().parse(body.messages)) {
    const text =
      typeof m.content === 'string' ? m.content : (m.content?.map((p) => p.text).join('') ?? '');
    if (m.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: z.string().parse(m.tool_call_id),
        output: text,
      });
      continue;
    }
    if (text || !m.tool_calls?.length) input.push({ role: m.role, content: text });
    for (const call of m.tool_calls ?? [])
      input.push({ type: 'function_call', call_id: call.id, ...call.function });
  }
  const tools = tool.array().nullish().parse(body.tools);
  const selected = choice.nullish().parse(body.tool_choice);
  const output = format.nullish().parse(body.response_format);
  return {
    model: body.model,
    input,
    store: false,
    stream: body.stream === true,
    ...(body.reasoning_effort && typeof body.reasoning_effort === 'string'
      ? { reasoning: { effort: body.reasoning_effort } }
      : {}),
    ...(body.temperature != null && { temperature: body.temperature }),
    ...(body.max_tokens != null && { max_output_tokens: body.max_tokens }),
    ...(tools?.length && {
      tools: tools.map((t) => ({
        type: t.type,
        ...t.function,
        strict: t.function.strict ?? false,
      })),
    }),
    ...(selected && {
      tool_choice:
        typeof selected === 'string'
          ? selected
          : { type: 'function', name: selected.function.name },
    }),
    ...(output && { text: { format: { ...output.json_schema, type: output.type } } }),
  };
}

const payload = z.object({
  id: z.string(),
  model: z.string(),
  created_at: z.number(),
  status: z.enum(['completed', 'incomplete']),
  output: z.array(z.looseObject({ type: z.string() })),
  usage: z
    .object({
      input_tokens: z.number(),
      input_tokens_details: z
        .object({ cached_tokens: z.int().nonnegative() })
        .nullish()
        .catch(null),
      cost: z.number().nonnegative().nullish().catch(null),
      output_tokens: z.number(),
      total_tokens: z.number(),
    })
    .nullish(),
});
const callItem = fn.extend({ call_id: z.string() });
const segment = z.object({
  type: z.string(),
  text: z.string().optional(),
  refusal: z.string().optional(),
});
function completion(value: unknown) {
  const r = payload.parse(value);
  const calls = [];
  let text = '',
    refusal = '';
  for (const item of r.output) {
    if (item.type === 'function_call') {
      const { call_id, ...details } = callItem.parse(item);
      calls.push({ id: call_id, type: 'function', function: details });
    } else if (item.type === 'message') {
      for (const part of segment.array().parse(item.content)) {
        text += part.text ?? '';
        refusal += part.refusal ?? '';
      }
    }
  }
  const reason = refusal
    ? 'content_filter'
    : r.status === 'incomplete'
      ? 'length'
      : calls.length
        ? 'tool_calls'
        : 'stop';
  return {
    id: r.id,
    model: r.model,
    created: r.created_at,
    object: 'chat.completion',
    choices: [
      {
        index: 0,
        finish_reason: reason,
        message: {
          role: 'assistant',
          content: text || null,
          ...(refusal && { refusal }),
          ...(calls.length && { tool_calls: calls }),
        },
      },
    ],
    usage: r.usage
      ? {
          prompt_tokens: r.usage.input_tokens,
          ...(r.usage.input_tokens_details && {
            prompt_tokens_details: r.usage.input_tokens_details,
          }),
          ...(r.usage.cost != null && { cost: r.usage.cost }),
          completion_tokens: r.usage.output_tokens,
          total_tokens: r.usage.total_tokens,
        }
      : null,
  };
}
export function responseBody(raw: string) {
  return JSON.stringify(completion(JSON.parse(raw)));
}

/** The Responses terminal event includes complete tool arguments and metered usage. */
export async function* responseStream(chunks: AsyncIterable<string>) {
  let meta = { id: '', model: 'gpt-6-luna', created: Math.floor(Date.now() / 1000) };
  let started = false;
  const frame = (delta: object, finish: string | null = null, usage?: unknown) =>
    'data: ' +
    JSON.stringify({
      ...meta,
      object: 'chat.completion.chunk',
      choices: usage ? [] : [{ index: 0, delta, finish_reason: finish }],
      usage,
    }) +
    '\n\n';
  for await (const event of splitEvents(chunks)) {
    const data = readData(event);
    if (!data) continue;
    const e = z.looseObject({ type: z.string() }).parse(JSON.parse(data));
    if (e.type === 'response.created') {
      const r = payload.pick({ id: true, model: true, created_at: true }).parse(e.response);
      meta = { id: r.id, model: r.model, created: r.created_at };
    }
    if (e.type === 'response.output_text.delta') {
      yield frame({ ...(!started && { role: 'assistant' }), content: z.string().parse(e.delta) });
      started = true;
    }
    if (e.type === 'error' || e.type === 'response.failed') {
      yield 'data: {"error":{"message":"OpenAI response failed"}}\n\n';
      return;
    }
    if (e.type !== 'response.completed' && e.type !== 'response.incomplete') continue;
    const done = completion(e.response);
    meta = { id: done.id, model: done.model, created: done.created };
    for (const { message, finish_reason } of done.choices) {
      if (!started) yield frame({ role: 'assistant', content: message.content });
      if (message.refusal) yield frame({ refusal: message.refusal });
      if (message.tool_calls)
        yield frame({ tool_calls: message.tool_calls.map((call, index) => ({ ...call, index })) });
      yield frame({}, finish_reason);
    }
    if (done.usage) yield frame({}, null, done.usage);
    yield 'data: [DONE]\n\n';
    return;
  }
}
