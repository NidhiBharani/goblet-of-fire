import type { INestApplication } from '@nestjs/common';
import { afterEach, expect, test } from 'vitest';
import { createApp } from '../src/app.js';
import { readSettingsOrExit } from '../src/settings.js';
import { freePort } from './services.js';

let app: INestApplication | undefined;

afterEach(async () => {
  await app?.close();
});

test('says only that the API is up, even when every dependency is down', async () => {
  const nothing = `127.0.0.1:${String(await freePort())}`;
  app = await createApp(
    readSettingsOrExit({
      DATABASE_URL: `postgresql://postgres:test@${nothing}/goblet`,
      REDIS_URL: `redis://${nothing}`,
      GRADING_URL: `http://${nothing}`,
      GATEWAY_CONTROL_URL: `http://${nothing}`,
      ADMIN_EMAIL: 'mara@shop.example',
    }),
  );
  await app.listen(0, '127.0.0.1');

  const response = await fetch(`${await app.getUrl()}/api/health`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});
