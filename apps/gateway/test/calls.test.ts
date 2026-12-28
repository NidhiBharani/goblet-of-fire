import { afterEach, beforeEach, expect, test } from 'vitest';
import { TestGateway } from './gateway.js';

let gateway: TestGateway;

beforeEach(async () => {
  gateway = await TestGateway.start();
});

afterEach(async () => {
  await gateway.close();
});

const settings = {
  model: 'deepseek-v4-pro',
  temperature: 0.2,
  thinking_effort: 'high',
  max_output_tokens: 4096,
};

/** What a harness might send of its own, in every form a provider is known to read. */
const callersOwn = {
  model: 'another-model',
  temperature: 1.5,
  max_tokens: 9,
  max_completion_tokens: 9,
  reasoning_effort: 'low',
  reasoning: { effort: 'low' },
  thinking: { type: 'disabled' },
  enable_thinking: false,
  chat_template_kwargs: { enable_thinking: false },
  fallbacks: ['another-model'],
  extra_body: { temperature: 1.5 },
};

test('sends the settings issued with the token, whatever the caller sent', async () => {
  const attempt = await gateway.issue({ settings });
  const tools = [{ type: 'function', function: { name: 'write', parameters: {} } }];

  await attempt.ask('default', { ...callersOwn, tools, top_p: 0.9 });

  expect(gateway.tries[0]?.body).toEqual({
    model: 'deepseek-v4-pro',
    temperature: 0.2,
    reasoning_effort: 'high',
    max_tokens: 4096,
    // The rest is the harness's own business.
    messages: [{ role: 'user', content: 'What is the total? [canned-model: default]' }],
    tools,
    top_p: 0.9,
  });
  expect(await attempt.record()).toMatchObject({ calls: [{ settings_sent: settings }] });
});

test('leaves a setting that was not issued to the model, even when the caller sent one', async () => {
  const attempt = await gateway.issue();

  await attempt.ask('default', callersOwn);

  expect(gateway.tries[0]?.body).toEqual({
    model: 'deepseek-v4-pro',
    messages: [{ role: 'user', content: 'What is the total? [canned-model: default]' }],
  });
});

test.each([{ stream: false }, { stream: true }])(
  'records a call as a trace event (stream: $stream)',
  async ({ stream }) => {
    const attempt = await gateway.issue({ settings });

    await (await attempt.ask('tool-call', { stream })).text();

    const text: unknown = expect.any(String);
    const number: unknown = expect.any(Number);
    expect(await attempt.record()).toEqual({
      steps: 1,
      tokens: 930,
      rate_limit_wait_ms: 0,
      over_budget: null,
      provider_fault: null,
      stopped_by_model: null,
      calls: [
        {
          type: 'model_call',
          time: text,
          settings_sent: settings,
          real_model: 'deepseek/deepseek-v4-pro-1201',
          input_tokens: 900,
          output_tokens: 30,
          cost_usd: 0.0004,
          duration_ms: number,
          rate_limit_wait_ms: 0,
          retries: 0,
          ending: 'answered',
        },
      ],
    });
  },
);

test('records no cost when none is reported', async () => {
  const attempt = await gateway.issue();

  await attempt.askAndRead('default');

  expect(await attempt.record()).toMatchObject({
    calls: [{ real_model: 'deepseek-v4-pro', cost_usd: null }],
  });
});

test('passes a streamed tool call on as the proxy link gave it', async () => {
  const attempt = await gateway.issue();

  const response = await attempt.ask('tool-call', {
    stream: true,
    stream_options: { include_usage: true },
  });

  expect(response.headers.get('content-type')).toContain('text/event-stream');
  expect(readEvents(await response.text())).toMatchObject([
    { choices: [{ delta: { role: 'assistant' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'write' } }] } }] },
    {
      choices: [
        {
          delta: {
            tool_calls: [{ function: { arguments: '{"path":"total.txt","content":"42"}' } }],
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 900, completion_tokens: 30 } },
    'end',
  ]);
});

test('counts the tokens of a stream whose caller did not ask for them, and sends it none', async () => {
  const attempt = await gateway.issue();

  const events = readEvents(await (await attempt.ask('default', { stream: true })).text());

  expect(events.at(-2)).toMatchObject({ choices: [{ finish_reason: 'stop' }] });
  expect(events.at(-1)).toBe('end');
  expect(await attempt.record()).toMatchObject({ tokens: 1010 });
});

test('keeps apart the records of attempts that run at once', async () => {
  const [first, second] = [await gateway.issue(), await gateway.issue()];

  await Promise.all([first.ask('default'), second.ask('tool-call'), second.ask('tool-call')]);

  expect(await first.record()).toMatchObject({ steps: 1, tokens: 1010 });
  expect(await second.record()).toMatchObject({ steps: 2, tokens: 1860 });
});

test('refuses a body that is not a chat request, and makes no call', async () => {
  const attempt = await gateway.issue();

  const response = await gateway.fetch('/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${attempt.token}` },
    body: '["What is the total?"]',
  });

  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: 'invalid_request' } });
  expect(await attempt.record()).toMatchObject({ steps: 0, calls: [] });
});

test('records a call the harness wrote wrongly, and does not try it again', async () => {
  const attempt = await gateway.issue();

  // The canned model answers a script it does not have as a provider answers a bad request.
  expect(await attempt.askAndRead('no-such-script')).toMatchObject({
    status: 400,
    body: { error: { code: 'unknown_script' } },
  });

  expect(gateway.tries).toHaveLength(1);
  expect(await attempt.record()).toMatchObject({
    provider_fault: null,
    stopped_by_model: null,
    calls: [{ ending: 'invalid_request', retries: 0 }],
  });
});

test('ends a call when its caller goes away', async () => {
  const attempt = await gateway.issue();
  const caller = new AbortController();
  const call = attempt.ask('silent', {}, { signal: caller.signal });
  await expect.poll(() => gateway.tries.length).toBe(1);

  caller.abort();

  await expect(call).rejects.toThrow();
  await expect
    .poll(() => attempt.record())
    .toMatchObject({
      provider_fault: null,
      calls: [{ ending: 'cancelled' }],
    });
});

test('ends a call when its token is revoked, and has it in the last record', async () => {
  const attempt = await gateway.issue();
  const call = attempt.ask('silent');
  await expect.poll(() => gateway.tries.length).toBe(1);

  expect(await attempt.revoke()).toMatchObject({ body: { calls: [{ ending: 'cancelled' }] } });

  expect((await call).status).toBe(401);
});

function readEvents(stream: string): unknown[] {
  return stream
    .trimEnd()
    .split('\n\n')
    .map((event) => event.replace(/^data: /, ''))
    .map((data): unknown => (data === '[DONE]' ? 'end' : JSON.parse(data)));
}

test('sends thinking effort under the entry’s parameter and records the outgoing value', async () => {
  const attempt = await gateway.issue({ settings, thinking_param: 'effort_level' });
  await attempt.ask('default', { ...callersOwn, effort_level: 'none' });
  expect(gateway.tries[0]?.body).toMatchObject({ effort_level: 'high' });
  expect(gateway.tries[0]?.body).not.toHaveProperty('reasoning_effort');
  expect(await attempt.record()).toMatchObject({ calls: [{ settings_sent: settings }] });
});
