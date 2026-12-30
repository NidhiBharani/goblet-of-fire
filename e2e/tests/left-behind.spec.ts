import { expect, test } from '@playwright/test';
import { answer, withId, withState } from '../answers.js';
import { channels } from '../channel-pair.js';
import { cleanupProbe } from '../cleanup-probe.js';
import { leftBehind } from '../compose.js';

test('a chat holds a gateway token during its reply and nothing after it', async ({ page }) => {
  test.setTimeout(180_000);
  const { root, pair } = await channels(page, 'Token script');
  const { id } = await answer(
    await page.request.post('/api' + root + '/chats', { data: pair }),
    withId,
  );
  const chat = '/api' + root + '/chats/' + id;
  const untilReady = () =>
    expect
      .poll(async () => (await answer(await page.request.get(chat), withState)).state, {
        timeout: 60_000,
      })
      .toBe('ready');
  await untilReady();
  // The model holds the second half of this reply back for 20 seconds.
  const sent = await page.request.post(chat + '/messages', {
    data: { text: '[canned-model: chat-in-progress]' },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  await expect.poll(leftBehind).toContain('token of ' + id);
  await untilReady();
  expect((await page.request.post(chat + '/end')).ok()).toBe(true);
  await expect
    .poll(() => leftBehind().filter((part) => part.endsWith(id)), { timeout: 30_000 })
    .toEqual([]);
});

test('the trials of all the other tests left nothing behind', async ({ request }) => {
  const probe = await cleanupProbe(
    request,
    'engineer@test.example',
    process.env['TEST_ACCOUNTS_PASSWORD'] ?? '',
    'Order total',
  );
  // A trial that a test did not wait for may still be running.
  await expect.poll(probe, { timeout: 90_000 }).toEqual([]);
});
