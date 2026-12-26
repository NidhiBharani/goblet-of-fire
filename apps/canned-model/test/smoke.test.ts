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
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${await app.getUrl()}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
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

test('answers with a rate limit until it clears, for each session', async () => {
  const question = 'What is the total? [canned-model: short-rate-limit]';

  const limited = await chat(question);
  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).toBe('1');
  expect(await limited.json()).toMatchObject({ error: { code: 'rate_limit_exceeded' } });

  await new Promise((done) => setTimeout(done, 1100));
  expect((await chat(question)).status).toBe(200);

  // The next session starts the script again.
  expect((await chat(question)).status).toBe(429);
});

test('clears the rate limit of each session that asks the same question at once', async () => {
  const question = 'Two at once. [canned-model: short-rate-limit]';

  expect((await chat(question)).status).toBe(429);
  expect((await chat(question)).status).toBe(429);

  await new Promise((done) => setTimeout(done, 1100));
  expect((await chat(question)).status).toBe(200);
  expect((await chat(question)).status).toBe(200);
});

test('keeps the rate limits of named sessions apart when one starts as another clears', async () => {
  const question = 'One after another. [canned-model: short-rate-limit]';
  const first = { 'x-session-id': 'first' };
  const second = { 'x-session-id': 'second' };

  expect((await chat(question, {}, first)).status).toBe(429);
  await new Promise((done) => setTimeout(done, 1100));

  expect((await chat(question, {}, second)).status).toBe(429);
  expect((await chat(question, {}, first)).status).toBe(200);
  // Trying again too soon does not start another limit.
  expect((await chat(question, {}, second)).status).toBe(429);
  await new Promise((done) => setTimeout(done, 1100));
  expect((await chat(question, {}, second)).status).toBe(200);
  expect((await chat(question, {}, second)).status).toBe(429);
});
