import { beforeAll, afterAll } from 'vitest';
import { WholePlatform } from './whole-platform.js';

export let platform: WholePlatform;

beforeAll(async () => {
  // The gateway's tries at a provider that is away are its own tests' business.
  platform = await WholePlatform.start({ RETRY_WAIT_SECONDS: '0.1' });
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});
