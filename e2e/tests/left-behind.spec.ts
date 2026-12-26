import { expect, test } from '@playwright/test';
import { leftBehind } from '../compose.js';

test('the trials of all the other tests left nothing behind', async () => {
  // A trial that a test did not wait for may still be running.
  await expect.poll(leftBehind, { timeout: 90_000 }).toEqual([]);
});
