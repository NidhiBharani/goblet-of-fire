import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an admin sets up a project, copies a profile and config and restores the archive', async ({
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
    await expect(page.getByRole('button', { name: starter })).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Project', exact: true })
    .selectOption({ label: 'Sample project' });
  for (const section of ['Agent profiles', 'Configs']) {
    await link(section).click();
    if (section === 'Configs')
      await page.getByLabel('Config to copy').selectOption({ label: 'House config' });
    await page.getByLabel('Destination project').selectOption({ label: project });
    await button('Copy latest version').click();
    await expect(page.getByText(/copied to Design team/)).toBeVisible();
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
