import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { TestGateway } from './gateway.js';

test('a judge ticket permits four calls on control and one collection of records, keeping the proxy key inside the gateway', async () => {
  const gateway = await TestGateway.start();
  try {
    const link = { address: gateway.cannedAddress, key: randomUUID() };
    const model = 'mistral-5-nano';
    const issued = await gateway.control('POST', '/platform-calls/issue', { link, model });
    expect(issued.status).toBe(201);
    const { token } = z.strictObject({ token: z.guid() }).parse(issued.body);
    expect(token === link.key).toBe(false);
    const request = { model: 'different-model', messages: [{ role: 'user', content: 'Total?' }] };
    for (const endpoint of ['issue', 'complete', 'records']) {
      const response = await gateway.fetch('/platform-calls/' + endpoint, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      expect(response.status).toBe(404);
    }
    const complete = (ticket: string) =>
      gateway.control('POST', '/platform-calls/complete', request, ticket);
    const records = (ticket: string) =>
      gateway.control('POST', '/platform-calls/records', {}, ticket);
    expect((await complete(randomUUID())).status).toBe(401);
    expect((await records(randomUUID())).status).toBe(401);
    expect((await complete(link.key)).status).toBe(401);
    for (let i = 0; i < 4; i++) {
      const reply = await complete(token);
      expect(JSON.stringify(reply).includes(link.key)).toBe(false);
      expect(reply).toMatchObject({
        status: 201,
        body: { model, choices: [{ message: { content: 'The total is 42.' } }] },
      });
    }
    expect((await complete(token)).status).toBe(401);
    const collected = await records(token);
    expect(JSON.stringify(collected).includes(link.key)).toBe(false);
    expect(collected.status).toBe(201);
    expect(collected.body).toMatchObject(
      Array.from({ length: 4 }, () => ({
        type: 'model_call',
        settings_sent: { model },
        ending: 'answered',
      })),
    );
    expect((await records(token)).status).toBe(401);
    expect((await complete(token)).status).toBe(401);
    expect(gateway.tries).toHaveLength(4);
    expect(
      gateway.tries.every(
        (t) => t.headers.authorization === 'Bearer ' + link.key && t.body.model === model,
      ),
    ).toBe(true);
  } finally {
    await gateway.close();
  }
});
