import { text } from '../response-fields.js';
import { startExperiment } from '../start-experiment.js';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import readExcel from 'read-excel-file/node';
import writeExcel from 'write-excel-file/node';
import { expect, test, type Page, type Locator } from '@playwright/test';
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

test('the task list filters by set and tags and keeps the selection in the address', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Task Sets' }).click();
  const focus = page.getByLabel('Filter by focus');
  const measures = page.getByLabel('Filter by measure');
  // Low-signal tasks have a table of their own on this page.
  const list = page
    .getByRole('table')
    .filter({ has: page.getByRole('columnheader', { name: 'Graders' }) });
  const tasks = list.getByRole('rowheader');

  const set = page.getByLabel('Filter by task set');
  const [setId] = await set.selectOption({ label: 'Project tasks' });
  await expect(tasks.filter({ hasText: 'Wrong answer' })).toBeVisible();
  const seeded = list.getByRole('row').filter({ hasText: 'Order total' });
  await expect(seeded.getByRole('cell')).toHaveText([
    /Project tasks\s*File analysis/,
    'Control',
    'Final answer matches',
    'No review',
    /Ready\s*Version 1/,
  ]);

  await expect(page.getByRole('button', { name: /Publish version/ })).toHaveCount(0);
  await measures.selectOption('control');
  await focus.selectOption('File analysis');

  await expect(tasks).toHaveText([/Order total/]);
  await expect(page.getByText(/^1 of \d+ tasks$/)).toBeVisible();
  // Wait for navigation to finish after both changes, then test the saved address.
  await expect(page).toHaveURL(
    ({ searchParams }) =>
      searchParams.get('taskSetId') === setId &&
      searchParams.get('focus') === 'File analysis' &&
      searchParams.get('measures') === 'control',
  );
  await page.reload();
  await expect(set.locator('option:checked')).toHaveText('Project tasks');
  await expect(focus).toHaveValue('File analysis');
  await expect(measures).toHaveValue('control');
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
  await expect(valueOf(page, 'Task set')).toHaveText('Project tasks');
  await expect(valueOf(page, 'Focus')).toHaveText('File analysis');
  await expect(valueOf(page, 'Measures')).toHaveText('Control');
  await page.goBack();
  await expect(tasks).toHaveText([/Order total/]);

  await focus.selectOption('');
  await expect(tasks.filter({ hasText: 'Wrong answer' })).toBeVisible();
});

const hiddenTest = {
  path: 'test_numbers.py',
  content: 'def test_inputs():\n    assert open("numbers.txt").read() == "40 2"',
};

async function savedTask(page: Page, base: string, publish: boolean) {
  const api = '/api' + base;
  const created = await page.request.post(api + '/tasks', {
    data: {
      key: 'TOTAL-1',
      name: 'Calculate total',
      taskSetId: base.slice('/projects/'.length),
      tags: { focus: 'Totals', measures: 'control' },
      reviewMode: 'none',
    },
  });
  expect(created.ok()).toBe(true);
  const task = api + '/tasks/' + text(await created.json(), 'taskId');
  const data = {
    startingFiles: [{ path: 'numbers.txt', content: '40 2' }],
    limits: { steps: 8, minutes: 2, memoryGb: 1 },
    networkPolicy: 'limited',
    allowedDomains: ['example.org'],
    steps: [
      {
        prompt: 'Add 40 and 2.',
        answer: { finalAnswer: '42' },
        checks: [
          { type: 'final_answer_equals', name: 'Total', expected: '42', required: true, weight: 3 },
          { type: 'file_exists', name: 'File', path: 'numbers.txt', weight: 1, required: false },
          {
            type: 'unit_tests',
            name: 'Inputs',
            command: 'pytest',
            test_files: [hiddenTest],
            weight: 1,
            required: false,
          },
        ],
        scoring: { rule: 'weighted', passMark: 90, rubricWeight: 0 },
      },
      ...(publish
        ? []
        : [
            {
              prompt: 'Return just the total.',
              session: 2,
              resetWorkspace: true,
              answer: { finalAnswer: '42' },
              checks: [{ type: 'final_answer_equals', name: 'Recall', expected: '42' }],
            },
          ]),
    ],
  };
  expect((await page.request.put(task + '/draft', { data })).ok()).toBe(true);
  const save = await page.request.post(task + '/versions', {
    data: { basedOnVersionId: null, note: 'Check arithmetic' },
  });
  expect(save.ok()).toBe(true);
  const id = text(await save.json(), 'versionId');
  const version = api + '/task-versions/' + id;
  expect((await page.request.post(version + '/validation')).ok()).toBe(true);
  await expect
    .poll(
      async () => text(await (await page.request.get(version + '/validation')).json(), 'state'),
      { timeout: 90000 },
    )
    .toBe('passed');
  if (publish) {
    expect((await page.request.post(version + '/ready')).ok()).toBe(true);
    expect(
      (
        await page.request.post(
          api + '/task-sets/' + base.slice('/projects/'.length) + '/versions',
          {
            data: { note: 'First release' },
          },
        )
      ).ok(),
    ).toBe(true);
  }
  return base + '/tasks/' + id;
}

function authorTest(
  title: string,
  run: (context: {
    page: Page;
    admin: Page;
    base: string;
    button: (name: string) => Locator;
    field: (name: string) => Locator;
  }) => Promise<void>,
) {
  test(title, async ({ page, browser }) => {
    test.setTimeout(420000);
    const admin = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
    await signIn(admin, 'admin');
    await expect(admin.getByRole('navigation', { name: 'Main' })).toBeVisible();
    const project: unknown = await (
      await admin.request.post('/api/projects', { data: { name: title } })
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
      await run({ page, admin, base, button, field });
    } finally {
      await admin.request.post('/api' + base + '/archive');
      await admin.close();
    }
  });
}

async function addConfigs(admin: Page, base: string) {
  const nav = admin.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Model Configs' }).click();
  await admin.getByLabel('Project', { exact: true }).selectOption({ label: 'Sample project' });
  await expect(admin.getByRole('link', { name: 'House model', exact: true })).toBeVisible();
  const source = new URL(admin.url()).pathname.split('/model-configs')[0] ?? '';
  for (const name of ['House model', 'Second model', 'House harness']) {
    if (name === 'House harness') await nav.getByRole('link', { name: 'Harness Configs' }).click();
    const url = await admin.getByRole('link', { name, exact: true }).getAttribute('href');
    if (!url?.startsWith(source + '/')) throw new Error('Missing ' + name);
    const parts = url.split('/');
    const versionId = parts.pop();
    const copied = await admin.request.post('/api' + parts.join('/') + '/copy', {
      data: { projectId: base.slice('/projects/'.length), versionId },
    });
    expect(copied.ok()).toBe(true);
  }
  const inForce = limitsAnswer(await (await admin.request.get('/api/experiment-limits')).json());
  const allowed = await admin.request.post('/api/experiment-limits', {
    data: { ...inForce, addresses: [...new Set([...inForce.addresses, 'example.org'])] },
  });
  expect(allowed.ok()).toBe(true);
  return async () => {
    expect((await admin.request.post('/api/experiment-limits', { data: inForce })).ok()).toBe(true);
  };
}
authorTest(
  'An Author writes, validates and publishes a weighted task',
  async ({ page, base, button, field }) => {
    await button('New task set').click();
    await field('Set name').fill('Arithmetic');
    await button('Create set').click();
    await button('New task').click();
    await expect(field('Task set')).toHaveValue(/.+/);
    await expect(field('Agent')).toHaveCount(0);
    await field('Task key').fill('TOTAL-1');
    await field('Name').fill('Calculate total');
    await field('Task set').selectOption({ label: 'Arithmetic' });
    await field('Focus').fill('Totals');
    await field('Measures').selectOption('control');
    await button('Create draft').click();
    await field('Step prompt').fill('Add 40 and 2.');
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
    await field('Hidden tests path').fill(hiddenTest.path);
    await field('Hidden tests content').fill(hiddenTest.content);
    await button('Weighted score').click();
    await field('Task pass mark (%)').fill('90');
    await button('Add step').click();
    await field('Step prompt').fill('Temporary');
    await button('Remove step').click();
    await button('Duplicate step').click();
    await field('Step prompt').fill('Return just the total.');
    await button('Move up').click();
    await expect(field('Step prompt')).toHaveValue('Return just the total.');
    await button('Move down').click();
    await field('Start a new session').check();
    await field('Reset workspace').check();
    await field('Step weight').fill('2');
    await field('Require this step to pass').check();
    await field('Stop on failure').check();
    await field('Step token limit').fill('800');
    await field('Check name').nth(1).fill('File');
    await button('Step 1').click();
    await button('Save version').click();
    await expect(field('Reason for version')).toHaveAccessibleDescription(
      'Give a reason to save a version.',
    );
    await expect(field('Reason for version')).toBeFocused();
    await field('Reason for version').fill('Check arithmetic');
    await button('Save version').click();
    await expect(page.getByRole('alert')).toContainText('Graders, name');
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
    await field('Filter by task set').selectOption({ label: 'Arithmetic' });
    await button('Publish version 1 of Arithmetic').click();
    await expect(page.getByRole('dialog').getByRole('listitem')).toHaveText([
      'Calculate total, version 1',
    ]);
    await expect(page.getByRole('dialog')).toContainText(/Added\s*Calculate total, version 1/);
    await field('Publication reason').fill('First release');
    await button('Publish').click();
    await expect(page.getByText(/Set version 1 is in use/)).toBeVisible();
    await page.getByRole('link', { name: 'Calculate total', exact: true }).click();
    await button('Copy task').click();
    await field('Destination task set').selectOption({ label: 'Project tasks' });
    await button('Create copy').click();
    await expect(field('Step prompt')).toHaveValue('Add 40 and 2.');
    await button('Step 2').click();
    await expect(field('Step prompt')).toHaveValue('Return just the total.');
    await expect(field('Start a new session')).toBeChecked();
    await expect(field('Reset workspace')).toBeChecked();
    await expect(field('Step weight')).toHaveValue('2');
    await expect(field('Require this step to pass')).toBeChecked();
    await expect(field('Stop on failure')).toBeChecked();
    await expect(field('Step token limit')).toHaveValue('800');
    await button('Step 1').click();
    await expect(field('Starting files content')).toHaveValue('40 2');
    await expect(field('Hidden tests path')).toHaveValue(hiddenTest.path);
    await expect(field('Task pass mark (%)')).toHaveValue('90');
    await field('Step prompt').fill('Multiply 40 by 2.');
    await field('Reason for version').fill('Different operation');
    await button('Save version').click();
    await expect(page.getByText('Version 1. Different operation')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Project tasks', exact: true })).toBeVisible();
    await page.goto(base + '/tasks');
    await field('Filter by task set').selectOption({ label: 'Arithmetic' });
    const original = page.getByRole('link', { name: 'Calculate total', exact: true });
    await expect(original).toHaveCount(1);
    await original.click();
    await expect(field('Step prompt')).toHaveValue('Add 40 and 2.');
  },
);
authorTest(
  'A changed check needs rescoring and a changed question leaves the shared results',
  async ({ page, admin, base, button, field }) => {
    await savedTask(page, base, true);
    await page.reload();
    const validation = page.getByRole('region', { name: /Validation/ });
    const restore = await addConfigs(admin, base);
    try {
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
      await page.getByRole('link', { name: 'Rubric', exact: true }).click();
      // The page left behind has a Reviewer field too, so wait for the editor.
      await expect(field('Reason for version')).toBeVisible();
      await expect(page.getByText('Private draft', { exact: true })).toHaveCount(0);
      await button('Save draft').click();
      await expect(page.getByText('Draft saved.', { exact: true })).toBeVisible();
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
      // The private draft explicitly saved in the rubric editor needs confirmation before replacement.
      const question = page.waitForEvent('dialog').then(async (dialog) => {
        await dialog.accept();
        return dialog.message();
      });
      await button('Draft from version 3').click();
      expect(await question).toBe('Replace your private draft with this version?');
      await field('Step prompt').fill('Add 41 and 1.');
      await expect(page.getByText(/Effect on results\. Rerun this task/)).toBeVisible();
      await button('No review').click();
      await field('Reason for version').fill('Change the operands');
      await button('Save version').click();
      await expect(page.getByText(/Version 4.*Change the operands/)).toBeVisible();
      // Current scoring follows the most recent ready version. A draft leaves
      // the previous question in use until this one passes validation.
      await admin.goto(base + '/runs');
      const row = admin.getByRole('rowheader').filter({ hasText: 'Calculate total' });
      await expect(row).toHaveText('Calculate total');
      await expect(admin.getByRole('region', { name: 'Scoring' })).toContainText('1 shared task');
      await button('Run validation').click();
      await button('Mark as ready').click({ timeout: 90000 });
      await expect(page.getByText('Not reviewed', { exact: true }).first()).toBeVisible();
      await admin.reload();
      await expect(row).toContainText('Left out of totals. The question changed.');
      await expect(admin.getByRole('region', { name: 'Scoring' })).toContainText('0 shared tasks');
      await admin.getByRole('button', { name: 'Original scoring' }).click();
      await expect(admin.getByRole('region', { name: 'Scoring' })).toContainText('1 shared task');
      await expect(row).toHaveText('Calculate total');
    } finally {
      await restore();
    }
  },
);
authorTest(
  'An Author estimates and runs the memory check for a multi-session task',
  async ({ page, admin, base, button, field }) => {
    const address = await savedTask(page, base, false);
    const restore = await addConfigs(admin, base);
    try {
      await page.goto(address);
      const validation = page.getByRole('region', { name: /Validation/ });
      // Several sessions, so pilot trials with memory off say whether it tests memory.
      await field('Memory check model config version').selectOption('House model v1');
      await field('Memory check harness config version').selectOption('House harness v1');
      await button('Estimate memory check cost').click();
      await expect(validation).toContainText(/3 trials, 6 calls, /);
      await button('Start memory check').click();
      await expect(
        page.getByRole('row', { name: /Cannot be solved with memory off/ }),
      ).toContainText(/(Memory required|Warning).*of 3 pilot trials passed with memory off/, {
        timeout: 120000,
      });
    } finally {
      await restore();
    }
  },
);
// Playwright isolates the generated folder for each upload test.
async function uploadRecallTask(field: (name: string) => Locator) {
  const folder = test.info().outputPath('RECALL-1');
  const steps = ['Add 40 and 2.', 'Repeat the previous total.'].map((prompt, index) => {
    const session = index + 1;
    const solution = resolve(folder, 'steps', String(session), 'solution');
    mkdirSync(solution, { recursive: true });
    writeFileSync(resolve(solution, 'answer.md'), '42');
    return {
      prompt,
      session,
      reset_workspace: session === 2,
      checks: [{ type: 'final_answer_equals', name: 'Total', expected: '42' }],
    };
  });
  const manifest = {
    key: 'RECALL-1',
    name: 'Recall a total',
    review_mode: 'none',
    tags: { focus: 'Arithmetic', measures: 'memory' },
    steps,
  };
  writeFileSync(resolve(folder, 'task.yaml'), JSON.stringify(manifest));
  await field('Choose folder').setInputFiles(folder);
}

authorTest(
  'Folder and ZIP errors leave imports unchanged before a valid draft is imported',
  async ({ page, base, button, field }) => {
    const set = await page.request.post('/api' + base + '/task-sets', {
      data: { name: 'Practice' },
    });
    expect(set.ok()).toBe(true);
    await page.goto(base + '/tasks');
    const importing = page.getByRole('region', { name: 'Import tasks' });
    const destination = importing.getByLabel('Destination set');
    await destination.selectOption({ label: 'Practice' });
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
    await uploadRecallTask(field);
    await expect(importing).toContainText('Create task');
    await expect(page.getByRole('row', { name: /RECALL-1/ })).toHaveCount(0);
    await destination.selectOption({ label: 'Project tasks' });
    await expect(button('Confirm import')).toHaveCount(0);
    await destination.selectOption({ label: 'Practice' });
    await uploadRecallTask(field);
    await button('Confirm import').click();
    await expect(importing.getByRole('status')).toHaveText('1 draft imported.');
    await uploadRecallTask(field);
    await expect(importing).toContainText('Replace my draft');
    await button('Cancel import').click();
    await expect(page.getByRole('row', { name: /RECALL-1/ })).toContainText('Recall a total');
    await expect(page.getByRole('row', { name: /RECALL-1/ })).toContainText('Practice');
    // A draft that was never a version is described by what it holds.
    await expect(page.getByRole('row', { name: /RECALL-1/ })).toContainText('Final answer equals');
  },
);

authorTest(
  'An author edits the Excel workbook, previews the changes and imports only drafts',
  async ({ page, base, button, field }) => {
    const importing = page.getByRole('region', { name: 'Import tasks' });
    await importing.getByLabel('Destination set').selectOption({ label: 'Project tasks' });
    await uploadRecallTask(field);
    await button('Confirm import').click();
    await expect(importing.getByRole('status')).toHaveText('1 draft imported.');
    const downloaded = page.waitForEvent('download');
    await button('Download Excel').click();
    const file = await downloaded;
    const sheets = await readExcel(await file.path(), { trim: false });
    expect(sheets.map(({ sheet }) => sheet)).toEqual(['Tasks', 'Steps', 'Checks', 'Criteria']);
    expect(sheets[0]?.data).toHaveLength(2);
    const steps = sheets[1]?.data;
    const second = steps?.find((row) => row[0] === 'RECALL-1' && row[1] === 2);
    if (!second) throw new Error('Missing second instruction');
    second[2] = 'Give the total again, as digits only.';
    second[4] = false;
    const upload = async () =>
      field('Choose Excel').setInputFiles({
        name: 'tasks.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: await writeExcel(sheets).toBuffer(),
      });
    await upload();
    await expect(importing).toContainText(
      'Memory tasks must reset the workspace between sessions.',
    );
    await expect(button('Confirm import')).toHaveCount(0);
    second[4] = true;
    await upload();
    await expect(importing.getByLabel('Draft changes')).toContainText('Replace my draft');
    await button('Confirm import').click();
    await expect(importing.getByRole('status')).toHaveText('1 draft imported.');
    const row = page.getByRole('row', { name: /RECALL-1/ });
    await expect(row).toContainText('Draft');
    await row.getByRole('link', { name: 'Recall a total' }).click();
    await button('Step 2').click();
    await expect(field('Step prompt')).toHaveValue('Give the total again, as digits only.');
    const versions = await page.request.get(
      '/api' + base + '/task-sets/' + base.slice('/projects/'.length) + '/versions',
    );
    expect(await versions.json()).toEqual([]);
  },
);
