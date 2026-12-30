import { randomBytes } from 'node:crypto';
import { chatAndAttemptIds, reusablePlatform, testEnvironment } from '@goblet/testing/platform';
import { expect } from '@playwright/test';
import { leftBehind, publishedAddress, query } from './compose.js';
import { startPlatform } from './start-platform.js';

/** Starts the platform with the canned model, and with the accounts and tasks made for tests. */
export default function globalSetup(): (() => Promise<void>) | undefined {
  const settings = {
    // The Run tab test scripts eight provider faults while the proxy link still answers.
    PROXY_FAULTS_BEFORE_PAUSE: '10',
    WIDEST_NETWORK_POLICY: 'limited',
  };
  Object.assign(process.env, testEnvironment, settings, {
    POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
    TEST_ACCOUNTS_PASSWORD: randomBytes(16).toString('hex'),
    // The setup helper and the admin journey use the same password.
    ADMIN_PASSWORD: randomBytes(16).toString('hex'),
  });
  if (process.env['GOF_REUSE'] === '1') {
    Object.assign(process.env, reusablePlatform('reset', settings));
    process.env['PLATFORM_URL'] = publishedAddress();
    return;
  }
  const stop = startPlatform('e2e');
  return async () => {
    try {
      // Each part has a different stack. The dedicated cleanup spec cannot
      // inspect trials and chats on a stack another part has already removed.
      if (query(chatAndAttemptIds).length) {
        await expect.poll(leftBehind, { timeout: 90_000 }).toEqual([]);
      }
    } finally {
      stop();
    }
  };
}
