import { attemptReason } from '../../apps/web/src/ui/words.js';
import { scriptAdapter } from '../adapter-fixtures.js';
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { compose } from '../compose.js';
import { text } from '../response-fields.js';
import { signIn } from '../sign-in.js';
import { resultOf, rowsOf, waitForEnd } from '../trial-page.js';

/** Real trials, some of them long. */
test.setTimeout(120_000);

/** Signs in as an Engineer and starts a trial of a task, which leaves its page open. */
async function startTrial(page: Page, taskName: string): Promise<void> {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Task Sets' }).click();
  await page.getByRole('link', { name: taskName, exact: true }).click();
  await runSelectedTask(page);
}

async function runSelectedTask(page: Page) {
  await page.getByLabel('Model config version', { exact: true }).selectOption('House model v1');
  await page.getByLabel('Harness config version', { exact: true }).selectOption('Script tools v1');
  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();
}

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
  await page.getByRole('link', { name: 'Task Sets' }).click();
  await page.getByRole('link', { name: 'Address probe, internet' }).click();

  await page.getByRole('button', { name: 'Start trial' }).click();

  await expect(page.getByRole('alert')).toContainText(
    'the task needs the network policy Internet, and the widest this platform allows is Limited',
  );
  await expect(
    page.getByRole('heading', { level: 1, name: 'Address probe, internet' }),
  ).toBeVisible();
});

test('the timeline tells a session from its question to its answer', async ({ page }) => {
  await startTrial(page, 'Planted file and memory');
  await waitForEnd(page, 'Passed');

  const versions = page.getByRole('region', { name: 'Versions' });
  await expect(versions.getByRole('link', { name: 'Script tools v1' })).toBeVisible();
  await expect(versions.getByRole('link', { name: 'House model v1' })).toBeVisible();
  await expect(versions).toContainText(scriptAdapter.label + ' ' + scriptAdapter.version);
  await expect(page.getByText(scriptAdapter.memory)).toContainText(/memory off\. .*\. \d/);
  await expect(rowsOf(page).filter({ hasText: 'Step 1' }).first()).toContainText('Tokens');
  const graders = page.getByRole('region', { name: 'Grader results' });
  await expect(graders).toContainText('all graders must pass');
  await expect(graders).toContainText('Score 100');
  await expect(graders).not.toContainText('Reference solution');
  await expect(page.getByRole('region', { name: 'Changed files' })).toContainText(
    'planted.txt Created',
  );
  const rows = rowsOf(page);
  const kinds = [
    'Session 1 started',
    'Task step 1 started',
    'Message\\s*From the harness',
    'Skills offered',
    'Message\\s*From the task',
    'Model call',
    'Tool call 1',
    'Tool call 2',
    // The harness runs the two calls at once, so their results come in the order they finished.
    'Tool result [12]',
    'Tool result [12]',
    'Model call',
    'Message\\s*From the agent',
    'Task step 1 ended',
    'Session 1 ended',
  ];
  await expect(rows).toHaveText(kinds.map((kind) => new RegExp(`^\\s*\\d+:\\d\\d\\s*${kind}`)));

  await expect(rows.nth(0)).toContainText('deepseek-v4-pro');
  // The harness's own instructions are long: they start folded, and open to the last line.
  const instructions = rows.filter({ hasText: 'From the harness' });
  await expect(instructions).toContainText('You are a coding assistant');
  // What is folded stays in the page, for the browser's own search.
  const end = instructions.getByText('</cwd>');
  await expect(end).toBeHidden();
  const ellipsis = instructions.getByText('…', { exact: true });
  await expect(ellipsis).toBeVisible();
  await instructions.getByRole('button', { name: 'Show all' }).click();
  await expect(end).toBeVisible();
  await expect(ellipsis).toHaveCount(0);
  await instructions.getByRole('button', { name: 'Show less' }).click();
  await expect(end).toBeHidden();
  await expect(rows.filter({ hasText: 'From the task' })).toContainText(
    'Write planted.txt in the workspace, and a memory.',
  );
  const call = rows.filter({ hasText: 'Tool call 1' });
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
  await expect(rows.filter({ hasText: 'Task step 1 ended' })).toContainText('Finished');
  await expect(rows.filter({ hasText: 'Session 1 ended' })).toContainText('Finished');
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

test('a trial shows what its model calls add up to', async ({ page }) => {
  await startTrial(page, 'Priced calls');
  await waitForEnd(page, 'Passed');

  const calls = page.getByRole('region', { name: 'Model calls' });
  await expect(calls.getByRole('row')).toHaveText([
    /^\s*Calls\s*Tokens in\s*Tokens out\s*Cost\s*$/,
    /^\s*Trial\s*2\s*2,100\s*30\s*\$0\.30\s*$/,
  ]);
  await expect(page.locator('.page-head')).toContainText('2,130 tokens, $0.30');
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
  await expect(resultOf(page)).toHaveText('Running', { timeout: 20_000 });

  compose('stop', 'api');
  await expect(page.getByRole('alert')).toContainText('did not answer', { timeout: 20_000 });
  compose('start', 'api');

  await expect(resultOf(page)).toHaveText('Passed', { timeout: 60_000 });
  await expect(page.getByRole('alert')).toBeHidden();

  // The limit lasts 20 seconds, which are no part of the trial's own time.
  const call = rowsOf(page).filter({ hasText: 'Model call' });
  await expect(call).toContainText(/Rate limit wait\s*2\d s/);
  await expect(call).toContainText(/Time\s*\d+(\.\d)? m?s/);
  await expect(page.locator('.page-head')).toContainText(
    /\d s, 1,010 tokens.* 2\d s waiting on a rate limit/,
  );
});

test('a trial that reached a limit says so first, and still shows its checks', async ({ page }) => {
  await startTrial(page, 'Overspend');
  await waitForEnd(page, 'Failed: out of steps, tokens or time');

  await expect(page.getByRole('region', { name: 'Grader results' })).toContainText(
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

  await expect(page.getByRole('region', { name: 'Check results' })).toHaveCount(0);
  await expect(page.getByText(/Trace cut off after event/)).toBeVisible();
  const panel = page.getByRole('region', { name: 'Grader results' });
  for (const n of [1, 2, 3, 4]) await expect(panel).toContainText('Attempt ' + String(n));
  await expect(panel).toContainText('143');
  const attempts = page.getByRole('region', { name: 'Attempts' }).getByRole('listitem');
  await expect(attempts).toHaveCount(4);
  await expect(attempts.first()).toContainText('Not scored: container fault');
  await expect(attempts.first()).toContainText('The container ended with code 143.');
  // The first three are the trial's retries, and count too. No reply said what it cost.
  await expect(page.getByRole('region', { name: 'Model calls' }).getByRole('row')).toHaveText([
    /Calls/,
    ...[1, 2, 3].map(
      (number) => new RegExp(`^\\s*Attempt ${String(number)}\\s*1\\s*1,000\\s*30\\s*Unknown\\s*$`),
    ),
    /^\s*Attempt 4, last\s*1\s*1,000\s*30\s*Unknown\s*$/,
    /^\s*Trial\s*4\s*4,000\s*120\s*Unknown\s*$/,
  ]);
  // Where the page still has two columns, the table keeps to its card.
  await page.setViewportSize({ width: 870, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(870);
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

/** An answer of the API with a trial, as far as it is changed here. */
function hasAttempts(
  answer: unknown,
): answer is { attempts: { trace: unknown[] }[]; grading: object } {
  return (
    typeof answer === 'object' && answer !== null && 'attempts' in answer && 'grading' in answer
  );
}

test('a settings mismatch names the differing setting beside the trial result', async ({
  page,
}) => {
  await startTrial(page, 'Order total');
  await waitForEnd(page, 'Passed');

  await page.route('**/api/projects/*/trials/*', async (route) => {
    const response = await route.fetch();
    const trial: unknown = await response.json();
    if (!hasAttempts(trial)) throw new Error('The API answered no trial');
    const last = trial.attempts.at(-1);
    if (!last) throw new Error('The trial has no attempt');
    const result = 'not_scored_settings_mismatch';
    const reason = 'The recorded maxOutputTokens differs from the config.';
    Object.assign(last, { state: 'fault', ending: result, reason });
    await route.fulfill({
      response,
      json: {
        ...trial,
        state: 'fault',
        result,
        checkResults: [],
        grade: undefined,
        grading: { ...trial.grading, checks: [], fault: reason, reason },
      },
    });
  });
  await page.reload();

  await expect(resultOf(page)).toHaveText('Not scored: settings mismatch');
  await expect(page.getByRole('region', { name: 'Grader results' })).toContainText(
    'The recorded maxOutputTokens differs from the config.',
  );
});

test('the timeline takes every type of event the contract has', async ({ page }) => {
  await startTrial(page, 'Order total');
  await waitForEnd(page, 'Passed');
  const before = await rowsOf(page).count();
  const folder = resolve(import.meta.dirname, '../../packages/contracts/examples/TraceEvent');
  const examples = globSync('*.json', { cwd: folder }).flatMap((file) => {
    const content: unknown = JSON.parse(readFileSync(resolve(folder, file), 'utf8'));
    return isExamples(content) ? Object.values(content.valid) : [];
  });
  expect(examples.length).toBeGreaterThan(12);

  // No harness reports all of them yet, so they are added to what the API answers for this trial.
  await page.route('**/api/projects/*/trials/*', async (route) => {
    const response = await route.fetch();
    const trial: unknown = await response.json();
    if (!hasAttempts(trial)) throw new Error('The API answered no trial');
    trial.attempts.at(-1)?.trace.push(...examples);
    await route.fulfill({ response, json: trial });
  });
  await page.reload();

  await expect(rowsOf(page)).toHaveCount(before + examples.length);
  const kinds = [
    ...[
      'Session 1 started',
      'Session 1 ended',
      'Task step 2 started',
      'Task step 2 ended',
      'Task step 2 skipped',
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
  const rows = rowsOf(page);
  const loaded = rows.filter({ hasText: 'Memory loaded' }).filter({ hasText: 'Harlow and Co.' });
  await expect(loaded).toContainText('MEMORY.md');
  await expect(loaded).toContainText('Harlow and Co. have 45 days to pay.');
  const written = rows.filter({ hasText: 'Memory written' }).filter({ hasText: '30 days to pay.' });
  await expect(written).toContainText('MEMORY.md');
  await expect(written.locator('dt')).toHaveText(['Before', 'After']);
  await expect(written.locator('dd')).toHaveText(['30 days to pay.', '45 days to pay.']);
  const offered = rows.filter({ hasText: 'Skills offered' }).filter({ hasText: 'shop-tone' });
  await expect(offered).toContainText('refund-policy v3');
  const used = rows.filter({ hasText: 'Skill used' });
  await expect(used).toContainText('refund-policy v3');
  await expect(used).not.toContainText('shop-tone');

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
    for (const name of [
      'Grader results',
      'Timeline',
      'Check results',
      'Model calls',
      'Versions',
      'Trial terms',
      'Network policy',
    ]) {
      const box = await page.getByRole('region', { name }).boundingBox();
      expect(box?.x, name).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? width), name).toBeLessThanOrEqual(width);
    }
    // Beside each other where there is room, and below each other where there is not.
    const timeline = await page.getByRole('region', { name: 'Timeline' }).boundingBox();
    const checks = await page.getByRole('region', { name: 'Check results' }).boundingBox();
    expect(
      (checks?.x ?? 0) === (timeline?.x ?? 0) || (checks?.x ?? 0) - (timeline?.x ?? 0) < 32,
    ).toBe(width < 860);
  });
}

test('a stopped trial shows before and after, with sizes alone for binary content', async ({
  page,
}) => {
  await startTrial(page, 'Frozen harness');
  await expect(page.getByText('1 minute', { exact: true })).toBeVisible();
  await waitForEnd(page, 'Failed: out of steps, tokens or time');
  const files = page.getByRole('region', { name: 'Changed files' });
  await expect(files).toContainText(/folder\/new\.txt Created/);
  await expect(files).toContainText(/removed\.txt Deleted/);
  await expect(files).toContainText(/binary\.dat.*Not text, 1 byte, before 10 bytes/s);
  await expect(files).not.toContainText('plain text');
  const changed = files.locator('details').filter({ hasText: 'changed.txt' });
  await changed.locator('summary').click();
  await expect(changed.locator('pre')).toHaveText(['before', 'after']);
});

test('the attempt list and run log explain a container refusal without daemon text', () => {
  expect(
    attemptReason('Docker refused: all predefined address pools have been fully subnetted'),
  ).toBe('Container failed to start.');
  expect(attemptReason('The container ended with code 143.')).toBe(
    'The container ended with code 143.',
  );
});

test('task step evidence survives a reset and explains a stopped trial above its pass mark', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const tasks = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Task Sets' });
  const base = (await tasks.getAttribute('href'))?.replace(/\/tasks$/, '') ?? '';
  const api = '/api' + base;
  const created = await page.request.post(api + '/tasks', {
    data: {
      key: 'STEP-EVIDENCE',
      name: 'Inspect the total',
      taskSetId: base.slice('/projects/'.length),
      tags: { focus: 'Totals', measures: 'control' },
      reviewMode: 'none',
    },
  });
  expect(created.ok()).toBe(true);
  const task = api + '/tasks/' + text(await created.json(), 'taskId');
  const assessment = (name: string, expected: string) => ({
    answer: { finalAnswer: expected },
    checks: [{ name, type: 'final_answer_equals', expected }],
  });
  const data = {
    startingFiles: [{ path: 'total.txt', content: '42' }],
    steps: [
      {
        prompt: 'Prepare the workspace. [canned-model: ' + scriptAdapter.name + '-step-evidence]',
        ...assessment('First total', '41'),
        weight: 2,
      },
      {
        prompt: 'Compute the total.',
        ...assessment('Revised total', '42'),
        resetWorkspace: true,
        stopOnFailure: true,
        required: true,
      },
      { prompt: 'Explain the result.', ...assessment('Explanation', 'One short.') },
    ],
    ...assessment('Final total', '41'),
    overallPassMark: 50,
  };
  expect((await page.request.put(task + '/draft', { data })).ok()).toBe(true);
  const saved = await page.request.post(task + '/versions', {
    data: { basedOnVersionId: null, note: 'Check the totals' },
  });
  expect(saved.ok()).toBe(true);
  const versionId = text(await saved.json(), 'versionId');
  const version = api + '/task-versions/' + versionId;
  expect((await page.request.post(version + '/validation')).ok()).toBe(true);
  await expect
    .poll(
      async () => text(await (await page.request.get(version + '/validation')).json(), 'state'),
      { timeout: 30000 },
    )
    .toBe('passed');
  expect((await page.request.post(version + '/ready')).ok()).toBe(true);
  await page.goto(base + '/tasks/' + versionId);
  await runSelectedTask(page);
  await waitForEnd(page, 'Failed: wrong result');

  const card = (name: string) => page.getByRole('region', { name, exact: true });
  const overall = card('Grader results');
  await expect(overall).toContainText('Score 60 of 100. Pass mark 50.');
  await expect(overall).toContainText('Stopped after step 2 failed.');
  await expect(overall.getByRole('row').filter({ hasText: 'Step 1' })).toContainText(
    /Step 1\s*2\s*2/,
  );
  const first = card('Task step 1');
  await expect(first).toContainText('First total');
  await expect(first).toContainText('Score 100 of 100');
  const total = first.locator('details').filter({ hasText: 'total.txt' });
  await total.locator('summary').click();
  await expect(total.locator('pre')).toHaveText(['42', '41']);
  const second = card('Task step 2');
  await expect(second).toContainText('Workspace reset');
  await expect(second).toContainText('No changes');
  await expect(second).toContainText('Revised total');
  await expect(second).toContainText('Score 0 of 100');
  await expect(second).toContainText('Required');
  await expect(second).toContainText('Stop on failure');
  const reference = second.locator('details').filter({ hasText: 'Reference solution' });
  await reference.locator('summary').click();
  await expect(reference).toContainText('42');
  await expect(card('Task step 3')).toContainText('Skipped');
  await expect(card('Task step 3')).toContainText('Explain the result.');
  await expect(card('Task assessment')).toContainText('Final total');
  await expect(card('Changed files')).toContainText('No changes');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
