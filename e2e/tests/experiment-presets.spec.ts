import { expect, test, type Page } from '@playwright/test';
import { primaryBuild } from '../adapter-fixtures.js';
import { matrixChoices } from '../choose-matrix.js';
import { signIn } from '../sign-in.js';

const region = (page: Page, name: string) => page.getByRole('region', { name });

test('an engineer fills in a plan from a preset, and one that misses something changes nothing', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await matrixChoices(page, 'Preset');
  const project = /\/projects\/[^/]+/.exec(page.url())?.[0];
  if (!project) throw new Error('Missing project');
  const builds: unknown = await (await page.request.get('/api/harness-builds')).json();
  if (!Array.isArray(builds)) throw new Error('Missing harnesses');
  const other: unknown = builds.find((b: { name: string }) => b.name === 'opencode');
  if (!other || typeof other !== 'object' || !('id' in other)) throw new Error('Missing OpenCode');
  const saved = await page.request.post('/api' + project + '/harness-configs', {
    data: { name: 'Preset scripts', reason: 'Compare harnesses', harnessBuildId: other.id },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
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
    await expect(configs.getByRole('row').nth(1)).toContainText(baseline);
    await expect(configs.getByRole('row').nth(2)).toContainText(compared);
  };
  await preset('Model comparison').click();
  await expect(preset('Model comparison')).toHaveAttribute('aria-pressed', 'true');
  await planned('gpt-6-luna', 'mistral-5-nano');
  await expect(card).toContainText('56 main tasks decide the verdict. No other tasks.');
  // 2 configs x 56 tasks x 5 trials.
  await expect(region(page, 'Tasks')).toContainText('= 560 trials');

  // Memory impact would have the memory tasks decide, but there is no memory-only pair.
  await preset('Memory impact').click();
  await expect(card).toContainText('Not filled in');
  await expect(card).toContainText('Choose harness configs that differ only in memory.');
  await expect(card).toContainText('12 main tasks would decide the verdict. 44 other tasks.');
  await expect(preset('Memory impact')).toHaveAttribute('aria-pressed', 'false');
  await planned('gpt-6-luna', 'mistral-5-nano');
  await expect(region(page, 'Tasks')).toContainText('= 560 trials');
  await preset('Memory impact').click();
  await expect(card).not.toContainText('Not filled in');
  await expect(card).toContainText('56 main tasks decide the verdict. No other tasks.');

  // The harness preset says what a harness gap is made of. Script tools uses the other harness with memory off.
  await preset('Harness comparison').click();
  await expect(card).toContainText('Memory is part of what differs between two harnesses');
  await expect(configs).toContainText(/OpenCode|Pi/);
  await expect(configs).toContainText('3 distinct runs');
  await expect(configs).toContainText('mistral-5-nano');
  // An upgrade cannot be combined, so it takes the place of the model comparison.
  await preset('Harness upgrade').click();
  await planned('Hermes Agent 1.1.0', primaryBuild);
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
  await planned('Hermes Agent 1.1.0', primaryBuild);
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByLabel('Search').fill('HARNESS VERSION');
  await expect(page.getByRole('row').filter({ hasText: 'From a preset' })).toContainText(
    'Harness version',
  );
});
