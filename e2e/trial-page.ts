import { expect, type Locator, type Page } from '@playwright/test';

/** The rows of the timeline, which each begin with the time and the kind of event. */
export function rowsOf(page: Page): Locator {
  return page.getByRole('region', { name: 'Timeline' }).getByRole('listitem');
}

/** The result of the trial beside its title, or its state while it has none. */
export function resultOf(page: Page): Locator {
  return page.locator('.page-head').getByRole('status');
}

/** Waits for the trial's result, which is the last thing that changes on its page. */
export async function waitForEnd(page: Page, result: string): Promise<void> {
  await expect(resultOf(page)).toHaveText(result, { timeout: 90_000 });
}

/** The value a page shows beside a name. */
export function valueOf(page: Page, name: string): Locator {
  return page
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${name}$`) })
    .locator('+ dd');
}

/** Reads the whole page of a trial of the seeded task that passed in the default harness. */
export async function readPassedOrderTotal(page: Page): Promise<void> {
  await waitForEnd(page, 'Passed');

  const kinds = [
    'Session 1 started',
    'Task step 1 started',
    // The two files of its memory, which are new and so empty.
    'Memory loaded\\s*MEMORY\\.md',
    'Memory loaded\\s*USER\\.md',
    'Message\\s*From the harness',
    'Skills offered',
    'Message\\s*From the task',
    'Model call',
    'Message\\s*From the agent',
    'Task step 1 ended',
    'Session 1 ended',
  ];
  const rows = rowsOf(page);
  await expect(rows).toHaveText(kinds.map((kind) => new RegExp(`^\\s*\\d+:\\d\\d\\s*${kind}`)));
  await expect(rows.nth(6)).toContainText('Reply with the total of its amount column.');
  await expect(rows.nth(8)).toContainText('The total is 42.');

  const checks = page.getByRole('region', { name: 'Check results' }).getByRole('listitem');
  await expect(checks).toHaveCount(1);
  await expect(checks).toContainText('Total stated');
  await expect(checks).toContainText('Passed');
  await expect(checks).toContainText('The final answer matches the pattern.');
  await expect(checks).toContainText(/Type\s*Final answer matches/);
  await expect(checks).toContainText(/Looked at\s*The final answer/);
  await expect(checks).toContainText(/Expected\s*\\b42\\b/);
  await expect(checks).toContainText(/Found\s*The total is 42\./);
}
