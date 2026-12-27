import { expect, test, type Page } from '@playwright/test';
import { query } from '../compose.js';
import { signIn } from '../sign-in.js';

const [kept, taken] = ['Recall 03, second model only', 'Recall 04, second model only'];

/** Saves a next version of a task, which needs an outside address, and publishes it in the task set. */
function publishNextVersion(task: string): void {
  query(`
    WITH last AS (
      SELECT v.* FROM "TaskVersion" v JOIN "Task" t ON t."id" = v."taskId"
        JOIN "Project" p ON p."id" = t."projectId"
      WHERE t."name" = '${task}' AND p."name" = 'Sample project' AND v."number" = 1
    ), next AS (
      INSERT INTO "TaskVersion" ("id", "taskId", "authorId", "number", "note", "question",
        "sessions", "startingFiles", "checks", "networkPolicy", "allowedDomains", "contentHash")
      SELECT gen_random_uuid(), "taskId", "authorId", "number" + 1, 'Needs an address', "question",
        "sessions", "startingFiles", "checks", 'limited', ARRAY['prices.example'],
        "contentHash" || '-next'
      FROM last RETURNING "id"
    ), state AS (
      INSERT INTO "TaskVersionState" ("versionId", "state") SELECT "id", 'not_reviewed' FROM next
    )
    INSERT INTO "TaskSetVersion" ("id", "setId", "number", "note", "taskVersionIds")
    SELECT gen_random_uuid(), s."setId", s."number" + 1, 'Publish for copy',
      array_replace(s."taskVersionIds", last."id", next."id")
    FROM "TaskSetVersion" s, last, next
    WHERE last."id" = ANY(s."taskVersionIds") ORDER BY s."number" DESC LIMIT 1`);
}

// Restore the published selection for later experiments without editing any version.
test.afterEach(() => {
  query(`
    WITH latest AS (
      SELECT DISTINCT ON ("setId") "setId", "number", "note"
      FROM "TaskSetVersion" ORDER BY "setId", "number" DESC
    )
    INSERT INTO "TaskSetVersion" ("id", "setId", "number", "note", "taskVersionIds", "incompleteReviewIds")
    SELECT gen_random_uuid(), l."setId", l."number" + 1, 'Restore after copy', original."taskVersionIds", original."incompleteReviewIds"
    FROM latest l CROSS JOIN LATERAL (
      SELECT * FROM "TaskSetVersion" v
      WHERE v."setId" = l."setId" AND v."note" <> 'Publish for copy'
      ORDER BY v."number" DESC LIMIT 1
    ) original WHERE l."note" = 'Publish for copy'`);
});

const region = (page: Page, name: string) => page.getByRole('region', { name });

test('an engineer copies an experiment, looks at what has changed, and lands on the plan of the new draft', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  const navigation = page.getByRole('navigation', { name: 'Main' });
  await navigation.getByText('Experiments').click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Memory pilot');
  await page.getByRole('button', { name: 'Create draft' }).click();
  const configs = region(page, 'Configs');
  await configs.getByLabel('Baseline').selectOption('House config v1');
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption('Second model v1');
  await configs.getByLabel('Label').fill('Second model');
  await page.getByLabel('Expected outcome').fill('The second model remembers more.');
  await region(page, 'Agents').getByLabel('Shop assistant').check();
  const tasks = region(page, 'Tasks');
  await tasks.getByRole('checkbox', { name: 'Use all shown', exact: true }).uncheck();
  for (const task of [kept, taken]) {
    await tasks.getByRole('checkbox', { name: `Main ${task}`, exact: true }).check();
  }
  await tasks.getByLabel('Trials per main task').fill('4');
  await page.getByLabel('Spending cap in tokens').fill('1000000');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  // The set in between holds the old version of one beside the new one of the other.
  for (const task of [taken, kept]) publishNextVersion(task);

  await navigation.getByText('Experiments').click();
  await page.getByRole('button', { name: 'Duplicate Memory pilot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Duplicate Memory pilot' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const duplicate = page.getByRole('button', { name: 'Duplicate Memory pilot' });
  await expect(duplicate).toBeFocused();
  await duplicate.press('Enter');
  const row = (name: string) =>
    dialog.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
  await expect(row('Baseline')).toContainText('House config v1');
  await expect(row('Tasks')).toContainText('2 main, 0 other');
  await expect(row('Trials per task')).toContainText('4 main, 5 other');
  await expect(row('Hypothesis')).toContainText('Not copied');
  for (const task of [kept, taken]) {
    await expect(row(task)).toContainText('Newer version');
    await expect(row(task)).not.toContainText('Not allowed');
  }
  await dialog.getByLabel(`Version of ${taken}`).selectOption('Version 2, newest');
  await expect(row(taken)).toContainText('Not allowed');
  await expect(row(taken)).toContainText('needs prices.example');
  await dialog.getByRole('button', { name: 'Open duplicate' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Copy of Memory pilot' })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Copied from Memory pilot')).toBeVisible();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('');
  const versionOf = (task: string) =>
    tasks
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: task, exact: true }) })
      .getByRole('cell')
      .nth(2);
  await expect(versionOf(kept)).toHaveText('1');
  await expect(versionOf(taken)).toHaveText('2');
  const missing = region(page, 'Readiness checks')
    .getByRole('listitem')
    .filter({ hasText: /^\s*No |which is not in/ });
  await expect(missing).toHaveText([/No hypothesis/, /needs prices\.example/]);

  // A change to the tasks leaves the version that was kept.
  await tasks.getByRole('checkbox', { name: `Use ${taken}`, exact: true }).uncheck();
  await page.getByLabel('Expected outcome').fill('It still remembers more.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(missing).toHaveCount(0);
  await expect(tasks.getByRole('checkbox', { name: `Main ${kept}`, exact: true })).toBeChecked();
  await expect(versionOf(kept)).toHaveText('1');

  await page.getByRole('link', { name: 'Memory pilot', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Memory pilot' })).toBeVisible();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('The second model remembers more.');
});
