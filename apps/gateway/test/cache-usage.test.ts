import { Readable } from 'node:stream';
import { Headers } from 'undici';
import { expect, test } from 'vitest';
import { readStream, readWhole } from '../src/reply.js';
import { responseBody } from '../src/responses.js';

const headers = new Headers();
const choices = [{ finish_reason: 'stop' }];
const usage = {
  prompt_tokens: 100,
  completion_tokens: 12,
  prompt_tokens_details: { cached_tokens: 60 },
};
test('cached tokens are part of the input, including an explicit cache miss', () => {
  for (const cached_tokens of [60, 0, 101, -2, null]) {
    const result = readWhole(
      headers,
      JSON.stringify({ choices, usage: { ...usage, prompt_tokens_details: { cached_tokens } } }),
    );
    if (result.kind !== 'finished') throw new Error('missing reply');
    expect(result.result.input_tokens).toBe(100);
    expect(result.result.cached_input_tokens).toBe(
      cached_tokens === 60 || cached_tokens === 0 ? cached_tokens : undefined,
    );
  }
});
test('a Responses reply retains usage and reported cost', () => {
  const text = responseBody(
    JSON.stringify({
      id: 'r',
      model: 'sample',
      created_at: 1,
      status: 'completed',
      output: [],
      usage: {
        input_tokens: 100,
        output_tokens: 12,
        total_tokens: 112,
        cost: 0.5,
        input_tokens_details: { cached_tokens: 60 },
      },
    }),
  );
  expect(readWhole(headers, text)).toMatchObject({
    result: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 12, cost_usd: 0.5 },
  });
});
test('split usage is recorded even if usage frames are hidden from the caller', async () => {
  const frames = Readable.from([
    ...[
      { choices },
      { choices: [], usage: { ...usage, completion_tokens: null } },
      { choices: [], usage: { completion_tokens: 12 } },
    ].map((part) => 'data: ' + JSON.stringify(part) + '\n\n'),
    'data: [DONE]\n\n',
  ]);
  const updates: unknown[] = [];
  const stream = readStream(headers, frames, false, (result) => updates.push(result));
  expect((await stream.next()).done).toBe(false);
  const final = await stream.next();
  expect(final).toMatchObject({
    done: true,
    value: { result: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 12 } },
  });
  expect(updates[0]).toMatchObject({
    input_tokens: 100,
    cached_input_tokens: 60,
    output_tokens: null,
  });
});
