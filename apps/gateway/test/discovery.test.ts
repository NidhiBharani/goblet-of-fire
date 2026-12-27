import { expect, test } from 'vitest';
import { TestGateway } from './gateway.js';

test('only control can discover models and only the public model fields leave the gateway', async () => {
  const gateway = await TestGateway.start();
  try {
    expect((await gateway.fetch('/models', { method: 'POST' })).status).toBe(404);
    const { body } = await gateway.control('POST', '/models', {});
    expect(body).toMatchObject({
      result: 'ok',
      models: expect.arrayContaining([
        {
          name: 'mistral-large-4',
          realModel: 'mistral/mistral-large-4',
          contextWindow: 1048576,
          maxOutputTokens: null,
          toolCalls: null,
          inputPricePerMillion: 2,
          outputPricePerMillion: 6,
        },
      ]),
    });
  } finally {
    await gateway.close();
  }
});

test('a saved link supplied on control replaces the environment for discovery and trial calls', async () => {
  const gateway = await TestGateway.start({ PROXY_LINK_URL: 'http://127.0.0.1:1' });
  try {
    const link = { address: gateway.cannedAddress, key: crypto.randomUUID() };
    expect((await gateway.control('POST', '/models', { link })).body).toMatchObject({
      result: 'ok',
    });
    const attempt = await gateway.issue({ link });
    expect((await attempt.ask('default')).status).toBe(200);
    expect(gateway.tries.every((t) => t.headers.authorization === 'Bearer ' + link.key)).toBe(true);
    expect(JSON.stringify(await attempt.record()).includes(link.key)).toBe(false);
  } finally {
    await gateway.close();
  }
});

test('a platform call on control uses the same link and returns the figures of the model call', async () => {
  const gateway = await TestGateway.start();
  try {
    const request = { messages: [{ role: 'user', content: 'Total?' }] };
    const call = { model: 'mistral-large-4', request };
    expect((await gateway.fetch('/platform-calls', { method: 'POST' })).status).toBe(404);
    const { body } = await gateway.control('POST', '/platform-calls', call);
    expect(body).toMatchObject({
      response: { choices: [{ message: { content: 'The total is 42.' } }] },
      call: {
        settings_sent: { model: 'mistral-large-4' },
        real_model: 'mistral-large-4',
        input_tokens: 1000,
        output_tokens: 10,
        ending: 'answered',
      },
    });
  } finally {
    await gateway.close();
  }
});
