import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { compose, query } from '../compose.js';
import { signIn } from '../sign-in.js';

/** Real trials, some of them long. */
test.setTimeout(120_000);

/** Signs in as an Engineer and starts a trial of a task, which leaves its page open. */
async function startTrial(page: Page, taskName: string): Promise<void> {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Tasks' }).click();
  await page.getByRole('link', { name: taskName, exact: true }).click();
  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();
}

test('an engineer reads the config and the task, and starts a trial', async ({ page }) => {
  const heading = (name: string) => page.getByRole('heading', { level: 1, name });
  const navigation = page.getByRole('navigation', { name: 'Main' });
  /** The value shown beside a name. */
  const valueOf = (name: string) =>
    page
      .getByRole('term')
      .filter({ hasText: new RegExp(`^${name}$`) })
      .locator('+ dd');

  await signIn(page, 'engineer');
  await expect(heading('Configs')).toBeVisible();
  await page.getByRole('link', { name: 'House config' }).click();
  await expect(heading('House config')).toBeVisible();
  await expect(valueOf('Harness')).not.toBeEmpty();
  await expect(valueOf('Harness version')).toHaveText(/\d/);
  await expect(valueOf('Model')).toHaveText('deepseek-v4-pro');
  await expect(valueOf('Temperature')).toHaveText('Model default');
  await expect(valueOf('Thinking effort')).toHaveText('Model default');
  await expect(valueOf('Max output tokens')).toHaveText('Model default');
  await expect(valueOf('Step budget')).toHaveText('30');
  await expect(valueOf('Token budget')).toHaveText('200,000');
  // Nothing on the screen can change it.
  await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);

  await navigation.getByRole('link', { name: 'Tasks' }).click();
  await expect(heading('Tasks')).toBeVisible();
  await page.getByRole('link', { name: 'Order total' }).click();
  await expect(heading('Order total')).toBeVisible();
  await expect(page.getByText('Reply with the total of its amount column.')).toBeVisible();
  const check = page.getByRole('row').filter({ hasText: 'Total stated' });
  await expect(check).toContainText('Final answer matches');
  await expect(check).toContainText(String.raw`\b42\b`);
  await expect(valueOf('Policy')).toHaveText('No internet');

  // Queued for as long as nothing takes trials.
  compose('pause', 'orchestrator');
  try {
    await page.getByRole('button', { name: 'Start trial' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();
    await expect(page).toHaveURL(/\/trials\/[\w-]+$/);
    await expect(page.getByRole('status')).toHaveText('Queued');
  } finally {
    compose('unpause', 'orchestrator');
  }
  await expect(page.getByRole('link', { name: 'House config, version 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Order total, version 1' })).toBeVisible();
  // Nothing loads the page again.
  await expect(page.getByRole('status')).toHaveText('Running', { timeout: 20_000 });
  await expect(page.getByRole('status')).toHaveText('Graded', { timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Outcome' })).toContainText('Passed');
  const result = page
    .getByRole('region', { name: 'Check results' })
    .getByRole('listitem')
    .filter({ hasText: 'Total stated' });
  await expect(result).toContainText('Passed');
  await expect(result).toContainText('The final answer matches the pattern.');
  await expect(result).toContainText(/Type\s*Final answer matches/);
  await expect(result).toContainText(/Looked at\s*The final answer/);
  await expect(result).toContainText(/Expected\s*\\b42\\b/);
  await expect(result).toContainText(/Found\s*The total is 42\./);
});

test('a trial under Limited shows its policy, its domains and what they mean', async ({ page }) => {
  await startTrial(page, 'Address probe, limited');

  const network = page.getByRole('region', { name: 'Network policy' });
  await expect(network).toContainText('Limited', { timeout: 30_000 });
  await expect(network.getByText('allowed.example', { exact: true })).toBeVisible();
  await expect(network).toContainText(
    'A result under Limited is less repeatable: the sites it reaches can change.',
  );
});

test('a task that needs more than the platform allows says so and starts nothing', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Tasks' }).click();
  await page.getByRole('link', { name: 'Address probe, internet' }).click();

  await page.getByRole('button', { name: 'Start trial' }).click();

  await expect(page.getByRole('alert')).toContainText(
    'the task needs the network policy Internet, and the widest this platform allows is Limited',
  );
  await expect(
    page.getByRole('heading', { level: 1, name: 'Address probe, internet' }),
  ).toBeVisible();
});

/** The rows of the timeline, which each begin with the time and the kind of event. */
const rowsOf = (page: Page) => page.getByRole('region', { name: 'Timeline' }).getByRole('listitem');

/** Waits for the trial's result, which is the last thing that changes on its page. */
async function waitForEnd(page: Page, result: string): Promise<void> {
  await expect(page.getByRole('region', { name: 'Outcome' })).toContainText(result, {
    timeout: 90_000,
  });
}

test('the timeline tells a session from its question to its answer', async ({ page }) => {
  await startTrial(page, 'Planted file and memory');
  await waitForEnd(page, 'Passed');

  const rows = rowsOf(page);
  const kinds = [
    'Session 1 started',
    'Message\\s*From the harness',
    'Message\\s*From the task',
    'Model call',
    'Tool call 1',
    'Tool call 2',
    // The harness runs the two calls at once, so their results come in the order they finished.
    'Tool result [12]',
    'Tool result [12]',
    'Model call',
    'Message\\s*From the agent',
    'Session 1 ended',
  ];
  await expect(rows).toHaveText(kinds.map((kind) => new RegExp(`^\\s*\\d+:\\d\\d\\s*${kind}`)));

  await expect(rows.nth(0)).toContainText('deepseek-v4-pro');
  // The harness's own instructions are long: they start folded, and open to the last line.
  await expect(rows.nth(1)).toContainText('You are a coding assistant');
  await expect(rows.nth(1)).not.toContainText('<cwd>');
  await rows.nth(1).getByRole('button', { name: 'Show all' }).click();
  await expect(rows.nth(1)).toContainText('</cwd>');
  await rows.nth(1).getByRole('button', { name: 'Show less' }).click();
  await expect(rows.nth(1)).not.toContainText('<cwd>');
  await expect(rows.nth(2)).toContainText('Write planted.txt in the workspace, and a memory.');
  const call = rows.nth(4);
  await expect(call).toContainText('write');
  await expect(call).toContainText('Files');
  await expect(call).toContainText('planted.txt');
  await expect(call).toContainText('planted in the workspace');
  // Each result carries the number of its own call, whichever came first. The memory is at home.
  for (const [number, path] of ['planted.txt', '~/'].entries()) {
    const result = rows.filter({ hasText: `Tool result ${String(number + 1)}` });
    await expect(result).toContainText('Succeeded');
    await expect(result).toContainText(/\d m?s/);
    await expect(result).toContainText(`Successfully wrote to ${path}`);
  }
  await expect(rows.nth(10)).toContainText('Finished');
});

test('a model call shows what was asked for, what answered, its settings and its tokens', async ({
  page,
}) => {
  await startTrial(page, 'Order total');
  await waitForEnd(page, 'Passed');

  const call = rowsOf(page).filter({ hasText: 'Model call' });
  await expect(call).toContainText(/Asked for\s*deepseek-v4-pro/);
  await expect(call).toContainText(/Answered by\s*\S/);
  await expect(call).toContainText(/Temperature\s*Model default/);
  await expect(call).toContainText(/Thinking effort\s*Model default/);
  await expect(call).toContainText(/Max output tokens\s*Model default/);
  await expect(call).toContainText(/Tokens\s*1,000 in, 10 out/);
  await expect(call).not.toContainText('Rate limit');
  // This reply carried no reasoning, and nothing says so.
  await expect(rowsOf(page).filter({ hasText: 'From the agent' })).toContainText(
    'The total is 42.',
  );
  await expect(page.getByText('Reasoning')).toHaveCount(0);
});

test('the reasoning a model shows stands apart from what it says', async ({ page }) => {
  await startTrial(page, 'Visible reasoning');
  await waitForEnd(page, 'Passed');

  const reply = rowsOf(page).filter({ hasText: 'From the agent' });
  await expect(reply.getByRole('group', { name: 'Reasoning' })).toContainText(
    '12 and 9 make 21, and 21 more make 42.',
  );
  await expect(reply.getByText('The total is 42.', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Reasoning' })).toHaveCount(1);
});

test('the screen goes on following a trial after the API was away', async ({ page }) => {
  await startTrial(page, 'Rate limit');
  await expect(page.getByRole('status')).toHaveText('Running', { timeout: 20_000 });

  compose('stop', 'api');
  await expect(page.getByRole('alert')).toContainText('did not answer', { timeout: 20_000 });
  compose('start', 'api');

  await expect(page.getByRole('status')).toHaveText('Graded', { timeout: 60_000 });
  await expect(page.getByRole('alert')).toBeHidden();

  // The limit lasts 20 seconds, which are no part of the trial's own time.
  const call = rowsOf(page).filter({ hasText: 'Model call' });
  await expect(call).toContainText(/Rate limit wait\s*2\d s/);
  await expect(call).toContainText(/Time\s*\d+(\.\d)? m?s/);
  await expect(page.locator('main header')).toContainText(
    /\d s, 1,010 tokens.* 2\d s waiting on a rate limit/,
  );
});

test('a trial that reached a limit says so first, and still shows its checks', async ({ page }) => {
  await startTrial(page, 'Overspend');
  await waitForEnd(page, 'Failed: out of steps, tokens or time');

  await expect(page.getByRole('region', { name: 'Outcome' })).toContainText(
    'The trial reached its budget of tokens.',
  );
  await expect(page.getByRole('region', { name: 'Check results' })).toContainText('Total stated');
  const rows = rowsOf(page);
  // A tool that no harness has, so its purpose can only have come from the event.
  const call = rows.filter({ hasText: 'Tool call' });
  await expect(call).toContainText('no_such_tool');
  await expect(call).toContainText('Other');
  await expect(rows.filter({ hasText: 'Tool result' })).toContainText('Failed');
  await expect(rows.filter({ hasText: /200,000 tokens, on step \d/ })).toContainText(
    'Limit reached',
  );
  await expect(rows.filter({ hasText: 'Model call' }).last()).toContainText('Refused over budget');
  await expect(rows.filter({ hasText: 'Session 1 ended' })).toContainText('Limit reached');
});

test('a retried trial shows each attempt, with its own result and trace', async ({ page }) => {
  await startTrial(page, 'Stop from inside');
  await waitForEnd(page, 'Not scored: container fault');

  await expect(page.getByRole('region', { name: 'Outcome' })).toContainText('143');
  await expect(page.getByRole('region', { name: 'Check results' })).toHaveCount(0);
  const attempts = page.getByRole('region', { name: 'Attempts' }).getByRole('listitem');
  await expect(attempts).toHaveCount(4);
  await expect(attempts.first()).toContainText('Not scored: container fault');
  await expect(attempts.first()).toContainText('The container ended with code 143.');
  const button = (number: number) =>
    page.getByRole('button', { name: `Attempt ${String(number)}` });
  await expect(button(4)).toHaveAttribute('aria-pressed', 'true');
  await expect(rowsOf(page).filter({ hasText: 'Session 1 started' })).toHaveCount(1);

  await button(1).click();

  await expect(button(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(4)).toHaveAttribute('aria-pressed', 'false');
  await expect(rowsOf(page).filter({ hasText: 'Session 1 started' })).toHaveCount(1);
});

/** What each file of `packages/contracts/examples` holds, as far as it is read here. */
function isExamples(content: unknown): content is { valid: Record<string, unknown> } {
  return typeof content === 'object' && content !== null && 'valid' in content;
}

test('the timeline takes every type of event the contract has', async ({ page }) => {
  await startTrial(page, 'Order total');
  await waitForEnd(page, 'Passed');
  const before = await rowsOf(page).count();
  const trialId = page.url().split('/').at(-1) ?? '';
  const folder = resolve(import.meta.dirname, '../../packages/contracts/examples/TraceEvent');
  const examples = globSync('*.json', { cwd: folder }).flatMap((file) => {
    const content: unknown = JSON.parse(readFileSync(resolve(folder, file), 'utf8'));
    return isExamples(content) ? Object.values(content.valid) : [];
  });
  expect(examples.length).toBeGreaterThan(12);

  // No harness reports all of them yet, so the test writes them as the orchestrator would.
  for (const [index, event] of examples.entries()) {
    query(`INSERT INTO "TraceEvent" ("attemptId", "position", "event")
      SELECT "id", ${String(1000 + index)}, $event$${JSON.stringify(event)}$event$
      FROM "Attempt" WHERE "trialId" = '${trialId}'`);
  }
  await page.reload();

  await expect(rowsOf(page)).toHaveCount(before + examples.length);
  const kinds = [
    ...[
      'Session 1 started',
      'Session 1 ended',
      'Message',
      'Model call',
      'Tool call',
      'Tool result',
    ],
    ...[
      'Memory loaded',
      'Memory written',
      'Skills offered',
      'Skill used',
      'Limit reached',
      'Error',
    ],
  ];
  for (const kind of kinds) await expect(rowsOf(page).filter({ hasText: kind })).not.toHaveCount(0);
  const badArguments = rowsOf(page).filter({ hasText: '{"path": ' });
  await expect(badArguments).toContainText('Arguments');
});

for (const width of [1280, 768, 390]) {
  test(`the screen fits ${String(width)} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await startTrial(page, 'Planted file and memory');
    await waitForEnd(page, 'Passed');

    const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
    expect(await pageWidth()).toBeLessThanOrEqual(width);
    for (const name of ['Outcome', 'Timeline', 'Check results', 'Versions', 'Network policy']) {
      const box = await page.getByRole('region', { name }).boundingBox();
      expect(box?.x, name).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? width), name).toBeLessThanOrEqual(width);
    }
    // Beside each other where there is room, and below each other where there is not.
    const timeline = await page.getByRole('region', { name: 'Timeline' }).boundingBox();
    const checks = await page.getByRole('region', { name: 'Check results' }).boundingBox();
    expect((checks?.y ?? 0) > (timeline?.y ?? 0)).toBe(width < 860);
  });
}
