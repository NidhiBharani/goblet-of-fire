import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an admin sets up a project, copies both configs and restores the archive', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const project = 'Design team';
  await link('Project settings').click();
  await button('New project').click();
  const name = page.getByRole('textbox', { name: 'Project name' });
  await name.fill('Sample project');
  await button('Create project').click();
  await expect(page.getByRole('dialog')).toContainText('already in use');
  await name.fill(project);
  await button('Create project').click();
  for (const starter of ['Focused business', 'Mixed use', 'Coding', 'File analysis'])
    await expect(link(starter)).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Project', exact: true })
    .selectOption({ label: 'Sample project' });
  for (const [section, source] of [
    ['Model Configs', 'House model'],
    ['Harness Configs', 'File analysis'],
  ] as const) {
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: section })
      .click();
    await link(source).click();
    await button('Usage and actions').click();
    await button('Copy to project').click();
    await page.getByLabel('Destination project').selectOption({ label: project });
    await button('Create copy').click();
    await expect(page.getByText(/Copied to Design team/)).toBeVisible();
    await button('Close').click();
  }
  await link('Project settings').click();
  const row = page.getByRole('row').filter({ hasText: project });
  await row.getByText('Rename').click();
  await name.fill(project + ' review');
  await button('Save name').click();
  await expect(row).toContainText('review');
  await row.getByText('Archive project').click();
  await button('Confirm archive').click();
  await row.getByText('Restore').click();
  await expect(row).toContainText('Active');
  await row.getByText('Archive project').click();
  await button('Confirm archive').click();
  await expect(row).toContainText('Archived');
});
