import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createApp } from '../src/app.js';

let app: INestApplication;

beforeAll(async () => {
  const folder = (path: string) => resolve(import.meta.dirname, path);
  app = await createApp([folder('../scripts'), folder('scripts')]);
  await app.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await app.close();
});

async function chat(
  question: string,
  options: Record<string, unknown> = {},
  session: { header?: string; address?: string } = {},
): Promise<Response> {
  const prefix = session.address ? `/sessions/${session.address}` : '';
  return fetch(`${await app.getUrl()}${prefix}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(session.header && { 'x-session-id': session.header }),
    },
    body: JSON.stringify({
      model: 'any-model',
      messages: [{ role: 'user', content: question }],
      ...options,
    }),
  });
}

test('answers a question that has no marker with the default script', async () => {
  const response = await chat('What is the total?');

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    object: 'chat.completion',
    model: 'any-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: 'The total is 42.' },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 },
  });
});

test('follows the script the question names, and streams its tool call', async () => {
  const response = await chat('Add up the sales. [canned-model: one-tool-call]', {
    stream: true,
    stream_options: { include_usage: true },
  });

  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const events = (await response.text()).trimEnd().split('\n\n');
  expect(events.pop()).toBe('data: [DONE]');
  const chunks = events.map((event): unknown => JSON.parse(event.replace(/^data: /, '')));
  const toolCall = (part: object) => ({
    object: 'chat.completion.chunk',
    choices: [{ delta: { tool_calls: [{ index: 0, ...part }] }, finish_reason: null }],
  });
  expect(chunks).toMatchObject([
    { choices: [{ delta: { role: 'assistant' }, finish_reason: null }] },
    toolCall({ type: 'function', function: { name: 'write', arguments: '' } }),
    toolCall({ function: { arguments: '{"path":"total.txt","content":"42"}' } }),
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 900, completion_tokens: 30, total_tokens: 930 } },
  ]);
});

const rateLimited = 'What is the total? [canned-model: short-rate-limit]';
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('answers with a rate limit until it clears', async () => {
  const session = { header: 'one-session' };

  const limited = await chat(rateLimited, {}, session);
  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).toBe('1');
  expect(await limited.json()).toMatchObject({ error: { code: 'rate_limit_exceeded' } });

  await wait(1100);
  expect((await chat(rateLimited, {}, session)).status).toBe(200);
  // The limit is over: the same call made again gets the same reply.
  expect((await chat(rateLimited, {}, session)).status).toBe(200);
});

test('rate limits a session whatever the timing of another that sends the same request', async () => {
  const first = { address: 'first' };
  const second = { address: 'second' };

  expect((await chat(rateLimited, {}, first)).status).toBe(429);
  await wait(300);
  // Trying again too soon neither lengthens the limit nor leaves one for another session.
  expect((await chat(rateLimited, {}, first)).status).toBe(429);
  await wait(800);
  expect((await chat(rateLimited, {}, first)).status).toBe(200);

  expect((await chat(rateLimited, {}, second)).status).toBe(429);
  await wait(1100);
  expect((await chat(rateLimited, {}, second)).status).toBe(200);
});

test('refuses a call for a rate-limited reply that does not name its session', async () => {
  const response = await chat(rateLimited);

  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: 'session_required' } });
});

test('answers with the error a script spells out', async () => {
  const response = await chat('What is the total? [canned-model: gateway-error]');

  expect(response.status).toBe(402);
  expect(await response.json()).toEqual({
    error: {
      message: 'The trial has made all 30 of its model calls.',
      type: 'budget_error',
      param: null,
      code: 'step_budget_reached',
    },
  });
});

test('gives the reasoning of a reply before its text, as LiteLLM does', async () => {
  const question = 'What is the total? [canned-model: reasoning]';
  const reasoning = '12 and 9 make 21, and 21 more make 42.';

  const whole = await chat(question);
  expect(await whole.json()).toMatchObject({
    choices: [{ message: { content: 'The total is 42.', reasoning_content: reasoning } }],
  });

  const streamed = await (await chat(question, { stream: true })).text();
  const deltas = streamed
    .split('\n\n')
    .filter((event) => event.startsWith('data: {'))
    .map((event): unknown => JSON.parse(event.replace(/^data: /, '')));
  expect(deltas).toMatchObject([
    { choices: [{ delta: { role: 'assistant' } }] },
    { choices: [{ delta: { reasoning_content: reasoning } }] },
    { choices: [{ delta: { content: 'The total is 42.' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ]);
});

test('answers by the model name asked for, where the script says so', async () => {
  const question = { role: 'user', content: 'Who are you? [canned-model: two-models]' };
  const ask = async (model: string, ...earlier: object[]) => {
    const response = await chat('', { model, messages: [question, ...earlier] });
    const body: unknown = await response.json();
    return { status: response.status, body };
  };
  const said = (content: string) => ({
    status: 200,
    body: { choices: [{ message: { content } }] },
  });

  expect(await ask('model-b')).toMatchObject(said('I am model B.'));
  expect(await ask('model-a')).toMatchObject(said('I am any other model.'));

  // Each model's replies end, or repeat, on their own.
  const reply = { role: 'assistant', content: 'Said.' };
  expect(await ask('model-b', reply)).toMatchObject(said('I am model B.'));
  expect(await ask('model-a', reply)).toMatchObject({
    status: 400,
    body: { error: { code: 'script_ended' } },
  });
});

test('lists the proxy names and the real models, limits and prices behind them', async () => {
  const origin = await app.getUrl();
  expect(await (await fetch(origin + '/v1/models')).json()).toHaveProperty(
    'data',
    expect.arrayContaining([expect.objectContaining({ id: 'mistral-large-4' })]),
  );
  const modelInfo: unknown = expect.objectContaining({
    max_input_tokens: 1048576,
    input_cost_per_token: 0.000002,
  });
  expect(await (await fetch(origin + '/model/info')).json()).toHaveProperty(
    'data',
    expect.arrayContaining([
      expect.objectContaining({
        model_name: 'mistral-large-4',
        litellm_params: { model: 'mistral/mistral-large-4' },
        model_info: modelInfo,
      }),
    ]),
  );
});
