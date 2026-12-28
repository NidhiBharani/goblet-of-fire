import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';

const region = (page: Page, name: string) => page.getByRole('region', { name });

test('an engineer fills in a plan from a preset, and one that misses something changes nothing', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('From a preset');
  await page.getByRole('button', { name: 'Create draft' }).click();
  const publication = page.getByLabel('Task set version', { exact: true });
  await publication.selectOption({ label: 'Project tasks v56' });
  await expect(region(page, 'Tasks')).toContainText('56 tasks shown, 0 used, 0 main');

  const card = region(page, 'Preset comparison');
  const preset = (name: string) => card.getByRole('button', { name });
  await expect(card.getByRole('button')).toHaveText([
    /Model comparison\s*Model, 56 main tasks/,
    /Harness comparison\s*Harness, 56 main tasks/,
    /Harness upgrade\s*Harness version, 56 main tasks/,
    /Skill impact\s*Skill, 4 main tasks, no verdict/,
    /Memory impact\s*Memory, 12 main tasks/,
  ]);

  const configs = region(page, 'Configs');
  const planned = async (baseline: string, compared: string) => {
    await expect(configs.getByLabel('Baseline').locator('option:checked')).toHaveText(baseline);
    await expect(configs.getByLabel('Config version').locator('option:checked')).toHaveText(
      compared,
    );
  };
  await preset('Model comparison').click();
  await expect(preset('Model comparison')).toHaveAttribute('aria-pressed', 'true');
  await planned('House config v1', 'Second model v1');
  await expect(card).toContainText('56 main tasks decide the verdict. No other tasks.');
  // 2 configs x 56 tasks x 5 trials.
  await expect(region(page, 'Tasks')).toContainText('= 560 trials');

  // Memory impact would have the memory tasks decide, but there is no memory-only pair.
  await preset('Memory impact').click();
  await expect(card).toContainText('Not filled in');
  await expect(card).toContainText('Make a config that differs from another only in the memory.');
  await expect(card).toContainText('12 main tasks would decide the verdict. 44 other tasks.');
  await expect(preset('Memory impact')).toHaveAttribute('aria-pressed', 'false');
  await planned('House config v1', 'Second model v1');
  await expect(region(page, 'Tasks')).toContainText('= 560 trials');
  await preset('Memory impact').click();
  await expect(card).not.toContainText('Not filled in');
  await expect(card).toContainText('56 main tasks decide the verdict. No other tasks.');

  // The harness preset says what a harness gap is made of. Script tools uses the other harness with memory off.
  await preset('Harness comparison').click();
  await expect(card).toContainText('Memory is part of what differs between two harnesses');
  await expect(configs.getByLabel('Config version').nth(1).locator('option:checked')).toHaveText(
    'Script tools v1',
  );

  // An upgrade cannot be combined, so it takes the place of the model comparison.
  await preset('Harness upgrade').click();
  await planned('Second build v1', 'House config v1');
  await expect(preset('Model comparison')).toHaveAttribute('aria-pressed', 'false');

  // The main tasks can still be changed by hand.
  await region(page, 'Tasks')
    .getByRole('checkbox', { name: /^Main Recall 01/ })
    .uncheck();
  await expect(card).toContainText('55 main tasks decide the verdict. 1 other task.');

  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.reload();
  await expect(preset('Harness upgrade')).toHaveAttribute('aria-pressed', 'true');
  await planned('Second build v1', 'House config v1');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByLabel('Search').fill('HARNESS VERSION');
  await expect(page.getByRole('row').filter({ hasText: 'From a preset' })).toContainText(
    'Harness version',
  );
});
