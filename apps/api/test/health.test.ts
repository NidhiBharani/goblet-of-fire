import type { INestApplication } from '@nestjs/common';
import { afterEach, expect, test } from 'vitest';
import { createApp } from '../src/app.js';
import { freePort } from './services.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
});

test('says only that the API is up, even when every dependency is down', async () => {
  const nothing = `127.0.0.1:${String(await freePort())}`;
  app = await createApp({
    databaseUrl: `postgresql://postgres:test@${nothing}/goblet`,
    redisUrl: `redis://${nothing}`,
    gradingUrl: `http://${nothing}`,
  });
  await app.listen(0, '127.0.0.1');

  const response = await fetch(`${await app.getUrl()}/api/health`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});
