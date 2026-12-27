import { expect, test } from '@playwright/test';
import { cleanupProbe } from '../cleanup-probe.js';

test('the trials of all the other tests left nothing behind', async ({ request }) => {
  const leftBehind = await cleanupProbe(
    request,
    'engineer@test.example',
    process.env['TEST_ACCOUNTS_PASSWORD'] ?? '',
    'Order total',
  );
  // A trial that a test did not wait for may still be running.
  await expect.poll(leftBehind, { timeout: 90_000 }).toEqual([]);
});
