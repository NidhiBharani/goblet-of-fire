import { chooseMatrix } from '../choose-matrix.js';
import { text, named } from '../response-fields.js';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';
async function assignJudge(page: Page) {
  const models: unknown = await (await page.request.get('/api/judges')).json();
  if (!Array.isArray(models)) throw new Error('Expected models');
  const model: unknown = models.find((j: { name: string }) => j.name === 'mistral-5-nano');
  if (
    !model ||
    typeof model !== 'object' ||
    !('modelEntryId' in model) ||
    typeof model.modelEntryId !== 'string'
  )
    throw new Error('Missing test judge');
  expect(
    (
      await page.request.put('/api/model-assignments/judge', {
        data: { modelEntryId: model.modelEntryId, reason: 'Calibrate the canned judge' },
      })
    ).ok(),
  ).toBe(true);
  return { modelEntryId: model.modelEntryId };
}

// Labels are final. A focused run can supply the same marks over HTTP.
async function eligibleJudge(page: Page) {
  const model = await assignJudge(page);
  const path = '/api/judges/' + model.modelEntryId;
  const eligible = async () => {
    const result: unknown = await (await page.request.get(path)).json();
    return (
      !!result && typeof result === 'object' && 'eligible' in result && result.eligible === true
    );
  };
  if (!(await eligible())) {
    const replies: unknown = await (await page.request.get('/api/calibration-replies')).json();
    if (!Array.isArray(replies)) throw Error('Missing replies');
    for (const value of replies) {
      const row: unknown = value;
      if (
        !row ||
        typeof row !== 'object' ||
        !('number' in row) ||
        typeof row.number !== 'number' ||
        !('labels' in row)
      )
        throw Error('Missing calibration reply');
      if (row.labels) continue;
      const data = Array.from({ length: 5 }, (_, i) => ({
        id: String(i + 1),
        met: row.number === 1 && i === 0,
        note: 'Human mark ' + String(i + 1),
      }));
      expect(
        (
          await page.request.put('/api/calibration-replies/' + String(row.number) + '/labels', {
            data,
          })
        ).ok(),
      ).toBe(true);
    }
    const session: unknown = await (await page.request.get('/api/session')).json();
    if (!session || typeof session !== 'object' || !('projects' in session))
      throw Error('Missing projects');
    const projectId = text(named(session.projects, 'Sample project'), 'id');
    expect((await page.request.post(path + '/calibrations', { data: { projectId } })).ok()).toBe(
      true,
    );
    await expect.poll(eligible, { timeout: 120000 }).toBe(true);
  }
  return model;
}
test('An admin labels 30 replies and calibrates the canned judge', async ({ page }) => {
  test.setTimeout(300000);
  await signIn(page, 'admin');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const nav = page.getByRole('navigation', { name: 'Main' });
  const openCalibration = async () => {
    await nav.getByRole('link', { name: 'Models' }).click();
    await page
      .getByRole('navigation', { name: 'Models' })
      .getByRole('link', { name: 'Judge calibration' })
      .click();
  };
  await openCalibration();
  const billed = page.getByLabel('Project charged for calibration');
  await expect(billed).toContainText('Sample project');
  await expect(billed).not.toContainText('Demo recorded');
  await assignJudge(page);
  for (let n = 1; n <= 30; n++) {
    if (n === 2) await page.reload();
    if (n <= 2) await button('Label replies').click();
    await expect(field('Reply')).toHaveValue(String(n));
    for (let i = 1; i <= 5; i++) {
      await field('Mark ' + String(i)).selectOption({
        label: n === 1 && i === 1 ? 'Met' : 'Not met',
      });
      await field('Human note ' + String(i)).fill('Human mark ' + String(i));
    }
    await button('Save labels').click();
    await expect(page.getByText('Reply ' + String(n) + ' saved.')).toBeVisible();
  }
  // The labels of a finished set are read, not changed.
  await expect(field('Mark 1')).toHaveCount(0);
  const labels = page.getByRole('dialog', { name: 'Labelled replies' });
  await expect(labels).toContainText('Its marks are final');
  await expect(labels.getByRole('cell', { name: 'Human mark 1' })).toBeVisible();
  await button('Close').click();
  await button('mistral-5-nano').click();
  await button('Estimate calibration cost').click();
  await expect(page.getByText(/30 calls/)).toBeVisible();
  await button('Start calibration').click();
  await expect(page.getByText('Eligible as judge')).toBeVisible({ timeout: 120000 });
  await expect(page.getByText(/149 of 150 marks/)).toBeVisible();
  await expect(page.getByText('10 of 10 known bad replies failed')).toBeVisible();
  await expect(page.getByText(/80% agreement/)).toBeVisible();
  await expect(page.getByText(/Kappa .+ to /)).toBeVisible();
  await expect(page.getByRole('row', { name: /Reply 1, Total is \$17/ })).toContainText(
    'Human mark 1',
  );
});
test('Judge settings warn of model overlap and keep the pass mark', async ({ page }) => {
  test.setTimeout(300000);
  await signIn(page, 'admin');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const nav = page.getByRole('navigation', { name: 'Main' });
  const model = await eligibleJudge(page);
  await nav.getByRole('link', { name: 'Experiments' }).click();
  await button('New experiment').click();
  await field('Name').fill('Judge overlap');
  await button('Create draft').click();
  await chooseMatrix(page, ['Second model v1'], ['House harness v1']);
  await page.getByRole('navigation', { name: 'Experiment' }).getByText('Settings').click();
  // The name is on the setting's group as well as on its control.
  const passMark = page.getByRole('spinbutton', { name: 'Rubric pass mark (%)' });
  const judge = page.getByRole('combobox', { name: 'Judge', exact: true });
  await passMark.fill('85');
  await judge.selectOption({ label: 'mistral-5-nano' });
  await expect(judge.locator('option')).not.toContainText(['gpt-6-luna']);
  await expect(page.getByText(/The judge is a model under comparison/).first()).toBeVisible();
  await button('Save draft').click();
  // A part of the page that is loading is a status too.
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.reload();
  await expect(passMark).toHaveValue('85');
  await expect(judge).toHaveValue(model.modelEntryId);
});
test('An admin tries a rubric, runs a scored trial and adds human marks', async ({ page }) => {
  test.setTimeout(300000);
  await signIn(page, 'admin');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const nav = page.getByRole('navigation', { name: 'Main' });
  const openCalibration = async () => {
    await nav.getByRole('link', { name: 'Models' }).click();
    await page
      .getByRole('navigation', { name: 'Models' })
      .getByRole('link', { name: 'Judge calibration' })
      .click();
  };
  await expect(nav).toBeVisible();
  await eligibleJudge(page);
  await field('Project').selectOption({ label: 'Other project' });
  await nav.getByRole('link', { name: 'Task Sets' }).click();
  await field('Destination set').selectOption({ label: 'Project tasks' });
  await field('Choose folder').setInputFiles(
    resolve(import.meta.dirname, '../task-folders/ADD-42'),
  );
  await button('Confirm import').click();
  await page.getByRole('link', { name: 'Mark the sum' }).click();
  await page.getByRole('link', { name: 'Rubric', exact: true }).click();
  await expect(page.getByText('Example missing')).toHaveCount(2);
  await page.getByLabel('Reasoning, why an answer is right').fill('40 plus two equals 42.');
  await field('Answer, an example that passes').fill('42');
  await field('Criterion weight').fill('5');
  await field('Required').check();
  await field('Pass example').fill('42');
  await field('Fail example').fill('41');
  await field('Pass mark (%)').fill('90');
  await button('Add good reply').click();
  await field('Good reply 1').fill('42');
  await button('Add bad reply').click();
  await field('Bad reply 1').fill('41');
  await field('Reply').fill('42');
  await button('Save draft and try reply').click();
  await expect(page.getByText('Score 100 of 100, pass mark 90%')).toBeVisible();
  await expect(page.getByText('Checked total')).toBeVisible();
  await field('Reply').fill('41');
  await button('Save draft and try reply').click();
  await expect(page.getByText('Not met', { exact: true })).toBeVisible();
  await expect(page.getByText('“41”')).toBeVisible();
  await field('Reason for version').fill('Test the sum');
  await button('Save version').click();
  await button('Run validation').click();
  await button('Mark as ready').click({ timeout: 90000 });
  await expect(page.getByText('Version 1. Test the sum')).toBeVisible();
  await expect(page.getByText('Not reviewed', { exact: true }).first()).toBeVisible();
  await field('Upload good replies').setInputFiles(
    ['42', 'Total 42', 'Equals 42', '42 41'].map((text, i) => ({
      name: String(i) + '.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(text),
    })),
  );
  await expect(page.getByText(/4 collected/)).toBeVisible();
  await expect(page.getByText('Add bad replies.')).toBeVisible();
  await field('Upload bad replies').setInputFiles({
    name: 'bad.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('41'),
  });
  await button('Estimate rubric test cost').click();
  await expect(page.getByText(/15 calls/)).toBeVisible();
  await button('Test rubric').click();
  await expect(page.getByText(/Marked both ways: Gives 42/)).toBeVisible({ timeout: 90000 });
  await field('Pilot model config version').selectOption('House model v1');
  await field('Pilot harness config version').selectOption('House harness v1');
  await button('Estimate pilot cost').click();
  await expect(page.getByText(/1 trial, /)).toBeVisible();
  await button('Start pilot run').click();
  await button('Use as good').click({ timeout: 90000 });
  await expect(page.getByText(/6 collected/)).toBeVisible();
  await nav.getByRole('link', { name: 'Rubrics' }).click();
  const rubric = page.getByRole('link', { name: 'Mark the sum' });
  await expect(rubric).toBeVisible();
  await expect(page.getByRole('link', { name: 'Order total' })).toHaveCount(0);
  await rubric.click();
  await button('Start trial').click();
  await expect(page.getByText('Checked total')).toBeVisible({ timeout: 90000 });
  await expect(page.getByText('“42”')).toBeVisible();
  await expect(page.getByText(/Judge mistral-5-nano\./)).toBeVisible();
  await expect(page.getByText(/Gives 42 Weight 5/)).toBeVisible();
  await page.route('**/api/judges', async (route) => {
    const response = await route.fetch();
    const entries: unknown = await response.json();
    if (!Array.isArray(entries)) throw new Error('Expected judge list');
    await route.fulfill({
      response,
      json: entries.map((entry: unknown) =>
        entry && typeof entry === 'object' && 'name' in entry && entry.name === 'mistral-5-nano'
          ? { ...entry, eligible: false, realModel: 'changed-model' }
          : entry,
      ),
    });
  });
  await expect(page.getByText('Score 100 of 100, pass mark 90%')).toBeVisible();
  await openCalibration();
  await expect(page.getByText(/The real model changed/)).toBeVisible();
  await button('Add replies').click();
  await button('Add reply').click();
  const extra = page.getByRole('dialog', { name: 'Additional labelled replies' });
  await expect(button('Finish marking')).toBeDisabled();
  await extra
    .getByLabel(/^Mark /)
    .first()
    .selectOption({ label: 'Met' });
  await extra
    .getByLabel(/^Human note /)
    .first()
    .fill('Gives the sum');
  await button('Save marks').click();
  await expect(extra).toContainText('Marks saved.');
  await page.reload();
  await button('Continue marking').click();
  await expect(extra.getByLabel(/^Human note /).first()).toHaveValue('Gives the sum');
  await expect(extra).not.toContainText('Judge’s marks');
  await button('Finish marking').click();
  await expect(extra).toContainText('Judge’s marks');
  await expect(button('Save marks')).toHaveCount(0);
});
