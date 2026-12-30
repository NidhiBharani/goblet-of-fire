import { randomBytes } from 'node:crypto';
import { reusablePlatform } from '@goblet/testing/platform';
import { expect } from '@playwright/test';
import { leftBehind, publishedAddress, query } from './compose.js';
import { startPlatform } from './start-platform.js';

/** Starts the platform with the canned model, and with the accounts and tasks made for tests. */
export default function globalSetup(): (() => Promise<void>) | undefined {
  Object.assign(process.env, {
    // A developer's own .env must not change what is tested.
    COMPOSE_DISABLE_ENV_FILE: '1',
    POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
    // No test calls a real model.
    CANNED_MODEL: '1',
    OPENAI_API_KEY: '',
    ALLOW_LIVE_MODEL_CALLS: '0',
    PROXY_LINK_KEY: '',
    PROXY_LINK_URL: '',
    // The Run tab test scripts eight provider faults while the proxy link still answers.
    PROXY_FAULTS_BEFORE_PAUSE: '10',
    ADMIN_EMAIL: 'mara@shop.example',
    TEST_TASKS: '1',
    WIDEST_NETWORK_POLICY: 'limited',
    TEST_ACCOUNTS_PASSWORD: randomBytes(16).toString('hex'),
    // The setup helper and the admin journey use the same password.
    ADMIN_PASSWORD: randomBytes(16).toString('hex'),
  });
  if (process.env['GOF_REUSE'] === '1') {
    Object.assign(
      process.env,
      reusablePlatform('reset', {
        PROXY_FAULTS_BEFORE_PAUSE: '10',
        WIDEST_NETWORK_POLICY: 'limited',
      }),
    );
    process.env['PLATFORM_URL'] = publishedAddress();
    return;
  }
  const stop = startPlatform('e2e');
  return async () => {
    try {
      // Each part has a different stack. The dedicated cleanup spec cannot
      // inspect attempts on a stack another part has already removed.
      if (query('SELECT "id" FROM "Attempt" LIMIT 1').length) {
        await expect.poll(leftBehind, { timeout: 90_000 }).toEqual([]);
      }
    } finally {
      stop();
    }
  };
}
