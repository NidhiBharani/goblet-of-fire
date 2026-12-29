import { afterEach, expect, test, vi } from 'vitest';
import { platformKey, TestGateway } from './gateway.js';

let gateway: TestGateway;

afterEach(async () => {
  await gateway.close();
});

const containing = (text: string): unknown => expect.stringContaining(text);

const correct = {
  status: 200,
  body: { choices: [{ message: { content: 'The total is 42.' } }] },
};

test('refuses the call that would pass the step budget', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue({ step_budget: 2 });

  expect((await attempt.ask('loop')).status).toBe(200);
  expect((await attempt.ask('loop')).status).toBe(200);
  expect(await attempt.record()).toMatchObject({ steps: 2, over_budget: null });

  expect(await attempt.askAndRead('loop')).toMatchObject({
    status: 403,
    body: {
      error: {
        type: 'budget_error',
        code: 'step_budget_reached',
        message: containing('step budget of 2'),
      },
    },
  });
  expect(gateway.tries).toHaveLength(2);
  expect(await attempt.record()).toMatchObject({
    steps: 2,
    over_budget: 'steps',
    provider_fault: null,
    calls: [{}, {}, { ending: 'refused_over_budget', input_tokens: null, retries: 0 }],
  });
});

test('lets calls made at the same time share one step budget', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue({ step_budget: 2 });

  const calls = await Promise.all([1, 2, 3, 4].map(() => attempt.ask('loop')));

  expect(calls.map(({ status }) => status).sort()).toEqual([200, 200, 403, 403]);
});

test('refuses the call that would pass the token budget', async () => {
  gateway = await TestGateway.start();
  // Each reply reports 60 tokens in and 40 out.
  const attempt = await gateway.issue({ token_budget: 200 });

  await attempt.askAndRead('loop');
  await attempt.askAndRead('loop');
  expect(await attempt.record()).toMatchObject({ tokens: 200, over_budget: null });

  expect(await attempt.askAndRead('loop')).toMatchObject({
    status: 403,
    body: {
      error: {
        type: 'budget_error',
        code: 'token_budget_reached',
        message: containing('token budget of 200'),
      },
    },
  });
  expect(gateway.tries).toHaveLength(2);
  expect(await attempt.record()).toMatchObject({ tokens: 200, over_budget: 'tokens' });
});

test('marks an attempt whose last reply went past the token budget', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue();

  // The reply cannot be known to be too long before it is there, so the caller still gets it.
  expect((await attempt.ask('overspend', { stream: true })).status).toBe(200);

  await expect
    .poll(() => attempt.record())
    .toMatchObject({
      tokens: 1_001_000,
      over_budget: 'tokens',
    });
});

test('waits out a rate limit, and shows the wait while it lasts', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue();

  const call = attempt.askAndRead('short-limit');
  // Read while the call still waits: nothing is recorded yet, and the time already counts.
  await expect
    .poll(async () => (await attempt.record()).rate_limit_wait_ms, { interval: 20 })
    .toBeGreaterThan(0);
  expect(await attempt.record()).toMatchObject({ calls: [] });

  expect(await call).toMatchObject(correct);
  const record = await attempt.record();
  expect(record).toMatchObject({ steps: 1, provider_fault: null, calls: [{ retries: 1 }] });
  expect(record.rate_limit_wait_ms).toBeGreaterThanOrEqual(990);
  const [recorded] = record.calls;
  expect(recorded?.rate_limit_wait_ms).toBeGreaterThanOrEqual(990);
  expect(recorded?.duration_ms).toBeGreaterThanOrEqual(recorded?.rate_limit_wait_ms ?? 0);
});

test('names the models whose rate limit a call waits out, until the wait has passed', async () => {
  gateway = await TestGateway.start();
  const limited = await gateway.issue();
  const other = await gateway.issue({
    settings: {
      model: 'other-chat',
      temperature: null,
      thinking_effort: null,
      max_output_tokens: null,
    },
  });
  const none = { status: 200, body: { models: [] } };
  expect(await gateway.control('GET', '/rate-limits')).toEqual(none);

  const call = limited.askAndRead('short-limit');
  expect(await other.askAndRead('default')).toMatchObject(correct);

  await expect
    .poll(() => gateway.control('GET', '/rate-limits'), { interval: 20 })
    .toEqual({ status: 200, body: { models: ['mistral-5-nano'] } });
  expect(await call).toMatchObject(correct);
  expect(await gateway.control('GET', '/rate-limits')).toEqual(none);
});

test('counts time that several calls waited at once only one time', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue();

  await Promise.all([attempt.ask('short-limit'), attempt.ask('short-limit')]);

  const { rate_limit_wait_ms: total } = await attempt.record();
  expect(total).toBeGreaterThanOrEqual(990);
  expect(total).toBeLessThan(1900);
});

const providerFault = {
  status: 502,
  body: { error: { type: 'provider_error', code: 'provider_fault' } },
};

test('takes a rate limit that does not clear in time for a provider fault', async () => {
  gateway = await TestGateway.start({ RATE_LIMIT_WAIT_SECONDS: '1' });
  const attempt = await gateway.issue();

  // The proxy link asks for 600 seconds, so there is no use in waiting even one.
  expect(await attempt.askAndRead('long-limit')).toMatchObject(providerFault);

  expect(await attempt.record()).toMatchObject({
    provider_fault: 'proxy_link_failed',
    over_budget: null,
    calls: [{ ending: 'provider_fault', rate_limit_wait_ms: 0 }],
  });
});

test.each(['unreachable', 'bad-key'])(
  'tries again and then answers with a provider error (%s)',
  async (script) => {
    gateway = await TestGateway.start();
    const attempt = await gateway.issue();

    expect(await attempt.askAndRead(script)).toMatchObject(providerFault);

    // The first try, and the three retries of the default setting.
    expect(gateway.tries).toHaveLength(4);
    expect(await attempt.record()).toMatchObject({
      provider_fault: 'proxy_link_failed',
      over_budget: null,
      stopped_by_model: null,
      calls: [{ ending: 'provider_fault', retries: 3, real_model: null }],
    });
  },
);

test('waits longer before each retry', async () => {
  gateway = await TestGateway.start({ RETRY_WAIT_SECONDS: '0.1', PROVIDER_RETRIES: '2' });
  const attempt = await gateway.issue();

  await attempt.askAndRead('unreachable');

  expect(gateway.tries).toHaveLength(3);
  // 100 ms, then 200 ms. None of it is a rate limit.
  const record = await attempt.record();
  expect(record.calls[0]?.duration_ms).toBeGreaterThanOrEqual(290);
  expect(record.rate_limit_wait_ms).toBe(0);
});

test('keeps the provider fault mark when a later call is answered', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue();

  await attempt.askAndRead('unreachable');
  expect(await attempt.askAndRead('default')).toMatchObject(correct);

  expect(await attempt.record()).toMatchObject({ provider_fault: 'proxy_link_failed' });
});

test('gives up on a proxy link that takes a call and says nothing', async () => {
  gateway = await TestGateway.start({ PROVIDER_SILENCE_SECONDS: '0.2' });
  const attempt = await gateway.issue();

  expect(await attempt.askAndRead('silent')).toMatchObject(providerFault);

  expect(gateway.tries).toHaveLength(1);
  expect(await attempt.record()).toMatchObject({ provider_fault: 'proxy_link_failed' });
});

test('ends a reply that is cut off part way with a provider error', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue();

  const stream = await (await attempt.ask('cut-off', { stream: true })).text();

  // The caller already has part of the reply, so it cannot be asked for again.
  expect(stream).toContain('"content":"The"');
  expect(stream).toContain('"code":"provider_fault"');
  expect(stream).not.toContain('[DONE]');
  expect(gateway.tries).toHaveLength(1);
  expect(await attempt.record()).toMatchObject({
    provider_fault: 'proxy_link_failed',
    calls: [{ ending: 'provider_fault' }],
  });
});

test.each([{ stream: false }, { stream: true }])(
  'marks an attempt the model refused, until a later call is answered (stream: $stream)',
  async ({ stream }) => {
    gateway = await TestGateway.start();
    const attempt = await gateway.issue();

    const refusal = await attempt.ask('refused-then-answered', { stream });
    expect(refusal.status).toBe(200);
    expect(await refusal.text()).toContain('"finish_reason":"content_filter"');
    expect(gateway.tries).toHaveLength(1);
    expect(await attempt.record()).toMatchObject({
      stopped_by_model: 'model_refused',
      provider_fault: null,
      calls: [{ ending: 'refused_by_model', input_tokens: 1000, output_tokens: 8, retries: 0 }],
    });

    await attempt.askAndRead('refused-then-answered', 1);
    expect(await attempt.record()).toMatchObject({
      stopped_by_model: null,
      calls: [{ ending: 'refused_by_model' }, { ending: 'answered' }],
    });
  },
);

test.each([
  { script: 'against-rules', mark: 'model_refused', ending: 'refused_by_model', code: '400' },
  {
    script: 'context-limit',
    mark: 'out_of_context',
    ending: 'context_limit_passed',
    code: 'context_length_exceeded',
  },
])('marks an attempt as $mark and does not try again', async ({ script, mark, ending, code }) => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue();

  // The provider's own words: a harness reads them to know that it should shorten the conversation.
  expect(await attempt.askAndRead(script)).toMatchObject({
    status: 400,
    body: { error: { code } },
  });

  expect(gateway.tries).toHaveLength(1);
  expect(await attempt.record()).toMatchObject({
    stopped_by_model: mark,
    provider_fault: null,
    calls: [{ ending, retries: 0 }],
  });
});

test('keeps the mark when the calls after it are refused over a budget', async () => {
  gateway = await TestGateway.start();
  const attempt = await gateway.issue({ step_budget: 1 });

  await attempt.askAndRead('refusal');
  await attempt.askAndRead('refusal');

  expect(await attempt.record()).toMatchObject({
    stopped_by_model: 'model_refused',
    over_budget: 'steps',
  });
});

test('starts with no proxy link key, says so, and answers a call with a clear error', async () => {
  gateway = await TestGateway.start({ PROXY_LINK_KEY: '' });
  expect(await gateway.control('GET', '/status')).toEqual({
    status: 200,
    body: { proxy_link: 'not_set' },
  });
  const attempt = await gateway.issue();

  expect(await attempt.askAndRead('default')).toMatchObject({
    status: 503,
    body: {
      error: {
        type: 'provider_error',
        code: 'proxy_link_not_set',
        message: containing('PROXY_LINK_KEY'),
      },
    },
  });
  expect(gateway.tries).toEqual([]);
  expect(await attempt.record()).toMatchObject({
    provider_fault: 'proxy_link_not_set',
    calls: [{ ending: 'provider_fault', retries: 0 }],
  });
});

test('says that the proxy link is set', async () => {
  gateway = await TestGateway.start();

  expect(await gateway.control('GET', '/status')).toMatchObject({ body: { proxy_link: 'set' } });
});

test('puts the canned model in the place of the proxy link, and gives it no key', async () => {
  gateway = await TestGateway.start({ CANNED_MODEL: '1' });
  expect(await gateway.control('GET', '/status')).toMatchObject({
    body: { proxy_link: 'canned_model' },
  });
  const attempt = await gateway.issue();

  expect(await attempt.askAndRead('default')).toMatchObject(correct);

  expect(gateway.tries[0]?.headers).not.toHaveProperty('authorization');
});

test('never gives the platform key away', async () => {
  const log = [vi.spyOn(process.stdout, 'write'), vi.spyOn(process.stderr, 'write')];
  gateway = await TestGateway.start();
  const attempt = await gateway.issue();
  // The canned model repeats the script it was asked for in its error, as a proxy may a key.
  const answers = [
    await attempt.askAndRead(platformKey),
    await attempt.askAndRead('default'),
    await attempt.askAndRead('bad-key'),
    await attempt.record(),
    await gateway.control('GET', '/status'),
  ];

  expect(JSON.stringify(answers)).not.toContain(platformKey);
  const logged = JSON.stringify(
    log.flatMap(({ mock }) => mock.calls.map(([text]) => String(text))),
  );
  expect(logged).toContain('no reply from the proxy link');
  expect(logged).not.toContain(platformKey);
  vi.restoreAllMocks();
});

test('the control interface checks whether the proxy answers without starting a model call', async () => {
  gateway = await TestGateway.start();
  expect(await gateway.control('POST', '/status/proxy-link', {})).toEqual({
    status: 200,
    body: { reachable: true },
  });
  expect(gateway.tries.map(({ body }) => body)).toEqual([{}]);
});

test('a configured but unreachable proxy link does not answer', async () => {
  gateway = await TestGateway.start({ PROXY_LINK_URL: 'http://127.0.0.1:1/v1' });
  expect(await gateway.control('POST', '/status/proxy-link', {})).toEqual({
    status: 200,
    body: { reachable: false },
  });
});

test('a model timeout replaces the proxy timeout without changing another attempt', async () => {
  gateway = await TestGateway.start({ PROVIDER_SILENCE_SECONDS: '0.1' });
  const long = await gateway.issue({ timeout_seconds: 5 });
  const normal = await gateway.issue();
  const pending = long.ask('silent');
  await vi.waitFor(() => {
    expect(gateway.tries).toHaveLength(1);
  });
  expect(await normal.askAndRead('silent')).toMatchObject(providerFault);
  expect((await long.record()).provider_fault).toBeNull();
  await long.revoke();
  await pending;
  expect(gateway.tries[0]?.body).not.toHaveProperty('timeout_seconds');
});

test('four active requests share the default limit with platform calls, and revocation releases capacity', async () => {
  gateway = await TestGateway.start();
  const attempts = await Promise.all(Array.from({ length: 5 }, () => gateway.issue()));
  const pending = attempts.map((a) => a.ask('silent'));
  try {
    await vi.waitFor(() => {
      expect(gateway.tries.length).toBeGreaterThanOrEqual(4);
    });
    await vi.waitFor(async () => {
      expect((await Promise.all(attempts.map((a) => a.record()))).map((r) => r.steps)).toEqual([
        1, 1, 1, 1, 1,
      ]);
    });
    const reply = gateway.control('POST', '/platform-calls', {
      model: 'test',
      request: { messages: [{ role: 'user', content: 'Total?' }] },
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(gateway.tries).toHaveLength(4);
    await Promise.all(attempts.map((a) => a.revoke()));
    expect(await reply).toMatchObject({
      status: 201,
      body: { response: correct.body },
    });
  } finally {
    await Promise.all(attempts.map((a) => a.revoke()));
    await Promise.all(pending);
  }
});

test('saved proxy limits replace environment limits, including zero retries', async () => {
  gateway = await TestGateway.start({ PROXY_CONCURRENCY: '3', PROVIDER_SILENCE_SECONDS: '5' });
  const link = {
    address: gateway.cannedAddress,
    revision: 1,
    limits: { concurrency: 1, timeoutSeconds: 0.4, retries: 0 },
  };
  const long = await gateway.issue({ link });
  const next = await gateway.issue({ link });
  const first = long.askAndRead('silent');
  await vi.waitFor(() => {
    expect(gateway.tries).toHaveLength(1);
  });
  const second = next.askAndRead('unreachable');
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(gateway.tries).toHaveLength(1);
  expect(await first).toMatchObject(providerFault);
  expect(await second).toMatchObject(providerFault);
  expect(gateway.tries).toHaveLength(2);
});

test('credentials alone never authorize a trial or a platform model call', async () => {
  gateway = await TestGateway.start({
    OPENAI_API_KEY: 'local-test-only',
    ALLOW_LIVE_MODEL_CALLS: '',
  });
  const attempt = await gateway.issue({
    settings: {
      model: 'gpt-6-luna',
      temperature: null,
      thinking_effort: null,
      max_output_tokens: null,
    },
  });
  expect((await attempt.ask('default')).status).toBe(503);
  const answer = await gateway.control('POST', '/platform-calls', {
    link: { address: gateway.cannedAddress, key: platformKey },
    model: 'mistral-5-nano',
    request: { messages: [{ role: 'user', content: 'Total?' }] },
  });
  expect(answer.body).toMatchObject({ response: null });
  expect(gateway.tries).toHaveLength(0);
});

test('Luna uses Responses for tool calls and streaming without sending its key to Mistral', async () => {
  gateway = await TestGateway.start({ OPENAI_API_KEY: 'local-test-only' });
  const attempt = await gateway.issue({
    settings: {
      model: 'gpt-6-luna',
      temperature: null,
      thinking_effort: 'low',
      max_output_tokens: 500,
    },
  });
  const first = await attempt.ask('default', {
    tools: [
      {
        type: 'function',
        function: { name: 'total', parameters: { type: 'object', properties: {} } },
      },
    ],
  });
  expect(await first.json()).toMatchObject({
    choices: [
      {
        finish_reason: 'tool_calls',
        message: { tool_calls: [{ id: 'call_1', function: { name: 'total', arguments: '{}' } }] },
      },
    ],
  });
  expect(gateway.tries[0]).toMatchObject({
    headers: { authorization: 'Bearer local-test-only' },
    body: {
      store: false,
      reasoning: { effort: 'low' },
      max_output_tokens: 500,
      tools: [{ type: 'function', name: 'total' }],
    },
  });
  const reply = await attempt.ask('default', {
    stream: true,
    messages: [
      { role: 'user', content: 'Total?' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'total', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '42' },
    ],
  });
  const stream = await reply.text();
  expect(stream).toContain('"content":"42"');
  expect(stream).toContain('[DONE]');
  expect(stream).not.toContain('local-test-only');
  expect(gateway.tries[1]?.body.input).toMatchObject([
    { role: 'user' },
    { type: 'function_call', call_id: 'call_1' },
    { type: 'function_call_output', call_id: 'call_1', output: '42' },
  ]);
  expect((await attempt.record()).calls).toMatchObject([
    { input_tokens: 10, output_tokens: 2 },
    { input_tokens: 10, output_tokens: 2 },
  ]);
  const other = await gateway.issue({
    settings: {
      model: 'mistral-5-nano',
      temperature: null,
      thinking_effort: 'max',
      max_output_tokens: null,
    },
  });
  expect(await other.askAndRead('default')).toMatchObject(correct);
  expect(gateway.tries[2]?.headers.authorization).toBe('Bearer ' + platformKey);
});
