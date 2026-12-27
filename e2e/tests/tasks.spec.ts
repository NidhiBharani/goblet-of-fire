import { startExperiment } from '../start-experiment.js';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { valueOf } from '../trial-page.js';

/** The limits in what the experiment limits route answers. */
function limitsAnswer(answer: unknown): { addresses: unknown[] } {
  const limits: unknown =
    answer && typeof answer === 'object' && 'limits' in answer ? answer.limits : undefined;
  if (
    !limits ||
    typeof limits !== 'object' ||
    !('addresses' in limits) ||
    !Array.isArray(limits.addresses)
  )
    throw new Error('Missing experiment limits');
  return { ...limits, addresses: limits.addresses };
}

test('the task list shows agents and tags and narrows to one agent, and a task shows its own', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Tasks' }).click();
  const filter = page.getByRole('group', { name: 'Agent' });
  const button = (name: RegExp) => filter.getByRole('button', { name });
  // Low-signal tasks have a table of their own on this page.
  const list = page
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: 'Graders' }) });
  const tasks = list.getByRole('rowheader');

  // The tasks made for tests have an agent of their own.
  await expect(button(/^All/)).toHaveAttribute('aria-pressed', 'true');
  await expect(tasks.filter({ hasText: 'Wrong answer' })).toBeVisible();
  const seeded = list.getByRole('row').filter({ hasText: 'Order total' });
  await expect(seeded.getByRole('cell')).toHaveText([
    /File analyst\s*File analysis/,
    'Control',
    'Final answer matches',
    'No review',
    /Ready\s*Version 1/,
  ]);

  await expect(page.getByRole('button', { name: /Publish version/ })).toHaveCount(0);
  await button(/^File analyst/).press('Space');

  await expect(tasks).toHaveText([/Order total/]);
  await expect(page.getByText(/^1 of \d+ tasks$/)).toBeVisible();
  // The address holds the choice, so a link and the way back keep it.
  await page.reload();
  await expect(button(/^File analyst/)).toHaveAttribute('aria-pressed', 'true');
  await expect(tasks).toHaveText([/Order total/]);

  await page.route('**/task-versions/*/validation', async (route) => {
    const id = route.request().url().split('/').at(-2);
    await route.fulfill({
      json: {
        versionId: id,
        state: 'passed',
        checks: [
          {
            name: 'memory_required',
            outcome: 'warning',
            detail: '1 of 3 pilot trials passed',
            grade: null,
          },
        ],
      },
    });
  });
  await page.getByRole('link', { name: 'Order total' }).click();
  await expect(page.getByRole('row', { name: /Cannot be solved with memory off/ })).toContainText(
    /Warning.*1 of 3 pilot trials passed/,
  );
  await expect(page.getByText(/Answers are hidden/)).toBeVisible();
  await expect(page.locator('.expected').first()).toBeVisible();
  await expect(valueOf(page, 'Agent')).toHaveText('File analyst');
  await expect(valueOf(page, 'Focus')).toHaveText('File analysis');
  await expect(valueOf(page, 'Measures')).toHaveText('Control');
  await page.goBack();
  await expect(tasks).toHaveText([/Order total/]);

  await button(/^All/).click();
  await expect(tasks.filter({ hasText: 'Wrong answer' })).toBeVisible();
});

test('an author writes, validates and publishes a task and starts a new version from its history', async ({
  page,
  browser,
}) => {
  test.setTimeout(420000);
  const admin = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  await signIn(admin, 'admin');
  await expect(admin.getByRole('navigation', { name: 'Main' })).toBeVisible();
  const project: unknown = await (
    await admin.request.post('/api/projects', { data: { name: 'Writing tasks' } })
  ).json();
  if (
    !project ||
    typeof project !== 'object' ||
    !('id' in project) ||
    typeof project.id !== 'string'
  )
    throw new Error('Missing project');
  const projectId = project.id;
  const base = '/projects/' + projectId;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  try {
    for (const role of ['author', 'engineer', 'reviewer']) {
      expect(
        (
          await admin.request.post('/api/invitations', {
            data: { projectId, role, email: role + '@test.example' },
          })
        ).ok(),
      ).toBe(true);
    }
    await signIn(page, 'author');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await page.goto(base + '/tasks');
    await button('New task').click();
    await field('Task key').fill('TOTAL-1');
    await field('Name').fill('Calculate total');
    await field('Agent').selectOption({ label: 'File analyst' });
    await field('Focus').fill('Totals');
    await field('Measures').selectOption('control');
    await button('Create draft').click();
    await field('Session 1').fill('Add 40 and 2.');
    await button('Add session').click();
    await field('Session 2').fill('Return just the total.');
    await button('Add file').first().click();
    await field('Starting files path').fill('numbers.txt');
    await field('Starting files content').fill('40 2');
    await field('Steps').fill('8');
    await field('Minutes').fill('2');
    await field('Memory (GB)').fill('1');
    await field('Network policy').selectOption('limited');
    await field('Allowed domains, one per line').fill('example.org');
    await field('Final answer').fill('42');
    await button('No review').click();
    await button('Add check').click();
    await field('Check name').first().fill('Total');
    await field('Expected value').fill('42');
    await field('Required').check();
    await field('Weight').fill('3');
    await field('Check type').selectOption('file_exists');
    await button('Add check').click();
    await field('Check name').last().fill('Total');
    await field('File path').fill('numbers.txt');
    await field('Check type').selectOption('unit_tests');
    await button('Add check').click();
    await field('Check name').last().fill('Inputs');
    await button('Add file').last().click();
    await field('Hidden tests path').fill('test_numbers.py');
    await field('Hidden tests content').fill(
      'def test_inputs():\n    assert open("numbers.txt").read() == "40 2"',
    );
    await button('Weighted score').click();
    await field('Task pass mark (%)').fill('90');
    await button('Save version').click();
    await expect(field('Reason for version')).toHaveAccessibleDescription(
      'Give a reason to save a version.',
    );
    await expect(field('Reason for version')).toBeFocused();
    await field('Reason for version').fill('Check arithmetic');
    await button('Save version').click();
    await expect(page.getByRole('alert')).toContainText('checks.name');
    await field('Check name').nth(1).fill('File');
    await button('Save version').click();
    await button('Run validation').click();
    const validation = page.getByRole('region', { name: /Validation/ });
    await expect(validation).toContainText('Untouched workspace fails', { timeout: 90000 });
    await validation.locator('summary').first().click();
    await expect(validation).toContainText('Expected 42');
    await button('Run again').click();
    await button('Mark as ready').click({ timeout: 90000 });
    await expect(page.getByText('Version 1. Check arithmetic')).toBeVisible();
    await expect(page.getByText('Not reviewed', { exact: true }).first()).toBeVisible();
    await page.goto(base + '/tasks');
    await button('Publish version 1').click();
    await expect(page.getByRole('dialog')).toContainText(/Added\s*Calculate total, version 1/);
    await field('Publication reason').fill('First release');
    await button('Publish').click();
    await expect(page.getByText(/Set version 1 is in use/)).toBeVisible();
    // Run the first published question in this isolated project before editing it.
    await admin
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Configs' })
      .click();
    await admin.getByLabel('Project', { exact: true }).selectOption({ label: 'Sample project' });
    await expect(admin.getByRole('link', { name: 'House config', exact: true })).toBeVisible();
    const source = new URL(admin.url()).pathname.split('/configs')[0];
    const configs: unknown = await (
      await admin.request.get('/api' + (source ?? '') + '/config-versions')
    ).json();
    if (!Array.isArray(configs)) throw new Error('Missing config versions');
    for (const name of ['House config', 'Second model']) {
      const config: unknown = configs.find(
        (c: unknown) => c && typeof c === 'object' && 'name' in c && c.name === name,
      );
      if (
        !config ||
        typeof config !== 'object' ||
        !('harnessBuildId' in config) ||
        !('modelEntryId' in config)
      )
        throw new Error('Missing ' + name);
      const made = await admin.request.post('/api' + base + '/configs', {
        data: {
          name,
          harnessBuildId: config.harnessBuildId,
          modelEntryId: config.modelEntryId,
          reason: 'Compare the original task',
        },
      });
      expect(made.ok()).toBe(true);
    }
    const inForce = limitsAnswer(await (await admin.request.get('/api/experiment-limits')).json());
    const allowed = await admin.request.post('/api/experiment-limits', {
      data: { ...inForce, addresses: [...new Set([...inForce.addresses, 'example.org'])] },
    });
    expect(allowed.ok()).toBe(true);
    await admin.goto(base + '/experiments');
    const { address } = await startExperiment(admin, 'Original question', {
      main: ['Calculate total'],
      addresses: ['example.org'],
      trialsPerTask: { main: 1, other: 1 },
    });
    await admin.goto(address + '/run');
    await expect(admin.getByRole('region', { name: 'Event log' })).toContainText('Completed', {
      timeout: 120000,
    });
    await page.getByRole('link', { name: 'Calculate total' }).click();
    await page.getByRole('link', { name: 'Edit task' }).click();
    await field('Expected value').fill('Forty-two');
    await expect(
      page.getByText(/Effect on results\. Rescore saved replies for free/),
    ).toBeVisible();
    await field('Reason for version').fill('Accept words');
    await button('Save version').click();
    await expect(page.getByText('Version 2. Accept words')).toBeVisible();
    // A version that was never validated says what a validation does, and nothing failed.
    await expect(validation).toContainText('Checks that the reference solution passes');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('link', { name: 'Versions' }).click();
    const checks = page.getByRole('row', { name: /^Checks/ });
    await expect(checks).toContainText('42');
    await expect(checks).toContainText('Forty-two');
    await expect(page.getByText('Unchanged').first()).toBeVisible();
    await expect(page.getByRole('row', { name: /Effect on results/ })).toContainText(/rescore/i);
    await button('Request rescoring').click();
    await expect(page.getByRole('dialog').getByRole('option').last()).toContainText(
      'engineer@test.example',
    );
    await button('Close').click();
    await button('Draft from version 1').click();
    await expect(field('Expected value')).toHaveValue('42');
    await button('Human only').click();
    await field('Reason for version').fill('Restore digits');
    await button('Save version').click();
    await expect(page.getByText(/A newer version was saved/)).toBeVisible();
    await expect(page.getByRole('table').first()).toContainText('Forty-two');
    await button('Save over newer version').click();
    await expect(page.getByText(/Version 3.*Restore digits/)).toBeVisible();
    await expect(button('Mark as ready')).toHaveCount(0);
    await button('Run validation').click();
    await expect(validation).toContainText(/Validation\s*Passed/, { timeout: 90000 });
    // Several sessions, so pilot trials with memory off say whether it tests memory.
    await field('Memory check config').selectOption({ label: 'House config, version 1' });
    await button('Estimate memory check cost').click();
    await expect(validation).toContainText(/3 trials, 6 calls, /);
    await button('Start memory check').click();
    await expect(page.getByRole('row', { name: /Cannot be solved with memory off/ })).toContainText(
      /(Memory required|Warning).*of 3 pilot trials passed with memory off/,
      {
        timeout: 120000,
      },
    );
    await page.getByRole('link', { name: 'Rubric', exact: true }).click();
    // The page left behind has a Reviewer field too, so wait for the editor.
    await expect(field('Reason for version')).toBeVisible();
    await field('Reviewer').selectOption({ label: 'Reviewer' });
    await expect(field('Reviewer').getByRole('option', { name: 'Author' })).toHaveCount(0);
    await button('Send for review').click();
    await expect(page.getByText('In review', { exact: true }).first()).toBeVisible();
    await field('Reviewer').selectOption({ index: 1 });
    await button('Change reviewer').click();
    await expect(page.getByText('Reviewer changed.')).toBeVisible();
    await button('Withdraw').click();
    await expect(page.getByText('Review withdrawn.')).toBeVisible();
    await page.getByRole('link', { name: 'Versions' }).click();
    await field('From').selectOption({ label: 'Version 1' });
    await expect(page.getByRole('row', { name: /^Checks/ })).toContainText('Unchanged');
    await expect(page.getByRole('row', { name: /Judge consistency/ })).toContainText('No judge');
    // The rubric editor opened a private draft, which this one would replace.
    const question = page.waitForEvent('dialog').then(async (dialog) => {
      await dialog.accept();
      return dialog.message();
    });
    await button('Draft from version 3').click();
    expect(await question).toBe('Replace your private draft with this version?');
    await button('No review').click();
    await field('Session 1').fill('Add 41 and 1.');
    await expect(page.getByText(/Effect on results\. Rerun this task/)).toBeVisible();
    await field('Reason for version').fill('Change the operands');
    await button('Save version').click();
    await expect(page.getByText(/Version 4.*Change the operands/)).toBeVisible();
    await admin.goto(base + '/runs');
    const row = admin.getByRole('rowheader').filter({ hasText: 'Calculate total' });
    // Current scoring keeps the released question until the new version is ready.
    await expect(row).toHaveText('Calculate total');
    await expect(admin.getByRole('region', { name: 'Scoring' })).toContainText('1 shared task');
    await button('Run validation').click();
    await expect(validation).toContainText(/Validation\s*Passed/);
    await button('Mark as ready').click();
    await expect(page.getByText('Not reviewed', { exact: true }).first()).toBeVisible();
    await admin.reload();
    await expect(row).toContainText('Left out of totals. The question changed.');
    await expect(admin.getByRole('region', { name: 'Scoring' })).toContainText('0 shared tasks');
    await admin.getByRole('button', { name: 'Original scoring' }).click();
    await expect(admin.getByRole('region', { name: 'Scoring' })).toContainText('1 shared task');
    await expect(row).toHaveText('Calculate total');

    await page.goto(base + '/tasks');
    const importing = page.getByRole('region', { name: 'Import tasks' });
    await field('Choose folder').setInputFiles(
      resolve(import.meta.dirname, '../task-folders/INVALID'),
    );
    await expect(importing).toContainText('prompt.md · prompt');
    await expect(importing).toContainText('task.yaml · limits.minutes');
    await field('Choose ZIP').setInputFiles({
      name: 'broken.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('broken'),
    });
    await expect(page.getByRole('alert')).toContainText('nothing was saved');
    await expect(importing).toContainText('upload · path');
    await button('Import sample tasks').click();
    await expect(page.getByRole('main').getByRole('status')).toHaveText('32 drafts imported.');
    await expect(page.getByRole('row', { name: /BUS-01/ })).toContainText('Decide a refund');
    // A draft that was never a version is described by what it holds.
    await expect(page.getByRole('row', { name: /MIX-07/ })).toContainText('Final answer equals');
  } finally {
    await admin.request.post('/api' + base + '/archive');
    await admin.close();
  }
});

test('admin calibrates a canned judge, edits a rubric, tries a reply and opens the scored trial', async ({
  page,
}) => {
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
  const models: unknown = await (await page.request.get('/api/judges')).json();
  if (!Array.isArray(models)) throw new Error('Expected models');
  const model: unknown = models.find((j: { name: string }) => j.name === 'qwen4-max');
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
  await button('qwen4-max').click();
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
  await nav.getByRole('link', { name: 'Experiments' }).click();
  await button('New experiment').click();
  await field('Name').fill('Judge overlap');
  await button('Create draft').click();
  await page
    .getByRole('region', { name: 'Configs' })
    .getByLabel('Baseline')
    .selectOption('Second model v1');
  await page.getByRole('navigation', { name: 'Experiment' }).getByText('Settings').click();
  // The name is on the setting's group as well as on its control.
  const passMark = page.getByRole('spinbutton', { name: 'Rubric pass mark (%)' });
  const judge = page.getByRole('combobox', { name: 'Judge', exact: true });
  await passMark.fill('85');
  await judge.selectOption({ label: 'qwen4-max' });
  await expect(judge.locator('option')).not.toContainText(['deepseek-v4-pro']);
  await expect(page.getByText(/The judge is a model under comparison/).first()).toBeVisible();
  await button('Save draft').click();
  // A part of the page that is loading is a status too.
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await page.reload();
  await expect(passMark).toHaveValue('85');
  await expect(judge).toHaveValue(model.modelEntryId);
  await field('Project').selectOption({ label: 'Other project' });
  await nav.getByRole('link', { name: 'Tasks' }).click();
  await field('Choose folder').setInputFiles(
    resolve(import.meta.dirname, '../task-folders/ADD-42'),
  );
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
  await field('Pilot config').selectOption({ index: 1 });
  await button('Estimate pilot cost').click();
  await expect(page.getByText(/1 trial, /)).toBeVisible();
  await button('Start pilot run').click();
  await button('Use as good').click({ timeout: 90000 });
  await expect(page.getByText(/6 collected/)).toBeVisible();
  await nav.getByRole('link', { name: 'Rubrics' }).click();
  await expect(page.getByRole('link', { name: 'Order total' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Mark the sum' }).click();
  await button('Start trial').click();
  await expect(page.getByText('Checked total')).toBeVisible({ timeout: 90000 });
  await expect(page.getByText('“42”')).toBeVisible();
  await expect(page.getByText(/Judge qwen4-max\./)).toBeVisible();
  await expect(page.getByText(/Gives 42 Weight 5/)).toBeVisible();
  await page.route('**/api/judges', async (route) => {
    const response = await route.fetch();
    const entries: unknown = await response.json();
    if (!Array.isArray(entries)) throw new Error('Expected judge list');
    await route.fulfill({
      response,
      json: entries.map((entry: unknown) =>
        entry && typeof entry === 'object' && 'name' in entry && entry.name === 'qwen4-max'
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
