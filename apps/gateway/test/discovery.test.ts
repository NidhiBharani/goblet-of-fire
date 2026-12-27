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
