import { expect, test, type Page } from '@playwright/test';
import { query } from '../compose.js';
import { signIn } from '../sign-in.js';

const kept = 'Recall 03, second model only';
const taken = 'Recall 04, second model only';

/** Saves a next version of a task that needs an outside address. No route makes a version yet. */
function saveNextVersion(task: string): void {
  query(`
    INSERT INTO "TaskVersion" ("id", "taskId", "number", "note", "question", "startingFiles",
      "checks", "networkPolicy", "allowedDomains", "contentHash", "authorId", "sessions")
    SELECT gen_random_uuid(), v."taskId", v."number" + 1, 'Needs an address', v."question",
      v."startingFiles", v."checks", 'limited', ARRAY['prices.example'], v."contentHash" || '-next',
      v."authorId", v."sessions"
    FROM "TaskVersion" v JOIN "Task" t ON t."id" = v."taskId"
      JOIN "Project" p ON p."id" = t."projectId"
    WHERE t."name" = '${task}' AND p."name" = 'Sample project' AND v."number" = 1`);
}

/** Publishes the first version of one task with the second of another, dated before the other sets. */
function publishTogether(first: string, second: string): void {
  query(`
    WITH made AS (
      INSERT INTO "TaskSet" ("id", "projectId", "name", "taskIds")
      SELECT gen_random_uuid(), p."id", 'Copied tasks', array_agg(t."id")
      FROM "Task" t JOIN "Project" p ON p."id" = t."projectId"
      WHERE p."name" = 'Sample project' AND t."name" IN ('${first}', '${second}')
      GROUP BY p."id" RETURNING "id", "projectId")
    INSERT INTO "TaskSetVersion" ("id", "setId", "number", "note", "taskVersionIds", "createdAt")
    SELECT gen_random_uuid(), made."id", 1, 'For a copy', array_agg(v."id"), '2026-01-01'
    FROM made JOIN "Task" t ON t."projectId" = made."projectId"
      JOIN "TaskVersion" v ON v."taskId" = t."id"
    WHERE (t."name" = '${first}' AND v."number" = 1) OR (t."name" = '${second}' AND v."number" = 2)
    GROUP BY made."id"`);
}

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
  for (const task of [kept, taken]) saveNextVersion(task);
  publishTogether(kept, taken);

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
