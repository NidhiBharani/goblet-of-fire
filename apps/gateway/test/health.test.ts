import type { INestApplication } from '@nestjs/common';
import { afterEach, expect, test } from 'vitest';
import { createApp } from '../src/app.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
});

test('says that the model gateway is up', async () => {
  app = await createApp();
  await app.listen(0, '127.0.0.1');

  const response = await fetch(`${await app.getUrl()}/health`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});
