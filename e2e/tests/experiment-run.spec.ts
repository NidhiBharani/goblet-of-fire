import { expect, test, type Page } from '@playwright/test';
import { startExperiment } from '../start-experiment.js';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';

/** Each run uses real trials. */
test.setTimeout(180_000);

const region = (page: Page, name: string) => page.getByRole('region', { name });

interface RunDraft {
  name: string;
  compared: string;
  agent: string;
  tasks: string[];
  trials: number;
  cap?: number;
}

async function saveDraft(page: Page, draft: RunDraft) {
  const { compared, agent, tasks: names, trials } = draft;
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page
    .getByLabel('Name')
    .fill(draft.cap ? 'Plan for a spending cap' : 'Plan for ' + draft.name);
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('button', { name: 'Lock plan and run' })).toBeDisabled();

  const configs = region(page, 'Configs');
  await configs.getByLabel('Baseline').selectOption('House config v1');
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption(`${compared} v1`);
  await configs.getByLabel('Label').fill(compared);
  await page.getByLabel('Expected outcome').fill('The second passes more often.');
  await region(page, 'Agents').getByLabel(agent).check();
  const tasks = region(page, 'Tasks');
  await tasks.getByRole('checkbox', { name: 'Use all shown', exact: true }).uncheck();
  for (const name of names) {
    await tasks.getByRole('checkbox', { name: `Use ${name}`, exact: true }).check();
    await tasks.getByRole('checkbox', { name: `Main ${name}`, exact: true }).check();
  }
  await tasks.getByLabel('Trials per main task').fill(String(trials));
  await page.getByLabel('Spending cap in tokens').fill(String(draft.cap ?? 1000000));
  // Ready, but what would be locked is what is saved.
  await expect(page.getByRole('button', { name: 'Lock plan and run' })).toBeDisabled();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
}

const capped: RunDraft = {
  name: 'Second model',
  compared: 'Second model',
  agent: 'Shop assistant',
  tasks: ['Recall 01, second model only'],
  trials: 2,
  cap: 10,
};
const retries: RunDraft = {
  name: 'Rate limit and retries',
  compared: 'Second build',
  agent: 'Platform tester',
  tasks: ['Rate limit', 'Provider outage'],
  trials: 1,
};
const outage: RunDraft = {
  name: 'Automatic recovery',
  compared: 'Second build',
  agent: 'Platform tester',
  tasks: ['Provider outage'],
  trials: 2,
};
const repeat: RunDraft = {
  name: 'Original recall',
  compared: 'Second model',
  agent: 'Shop assistant',
  tasks: ['Recall 01, second model only'],
  trials: 1,
};

// Exercise each original form and its lock, dirty and saved states on its own.
// A Run tab failure can then be retried without repeating the form.
for (const draft of [capped, retries, outage, repeat]) {
  test('the Plan tab saves the draft for ' + draft.name, async ({ page }) => {
    await saveDraft(page, draft);
  });
}

async function openDraft(page: Page, draft: RunDraft) {
  await signIn(page, 'engineer');
  await page.waitForURL(/\/projects\//);
  const { address } = await startExperiment(page, draft.name, {
    main: draft.tasks,
    comparedName: draft.compared,
    trialsPerTask: { main: draft.trials, other: 5 },
    tokenCap: draft.cap ?? 1_000_000,
    draft: true,
  });
  await page.goto(address);
}

/** The Run tab is read again until it says that the run is over. */
async function waitUntilCompleted(page: Page, timeout = 150_000): Promise<void> {
  await expect(async () => {
    await page.reload();
    const badge = page.getByRole('main').getByText('Completed', { exact: true }).first();
    await expect(badge).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout });
}

test('an engineer locks a plan and runs it, and its Run tab counts the trials', async ({
  page,
}) => {
  const navigation = page.getByRole('navigation', { name: 'Main' });
  const badge = (state: string) => page.getByRole('main').getByText(state, { exact: true }).first();
  const start = page.getByRole('button', { name: 'Lock plan and run' });
  await openDraft(page, capped);

  // 2 configs x 1 task x 2 trials, and nothing takes them yet.
  compose('pause', 'orchestrator');
  const count = (name: string) =>
    region(page, 'Trials')
      .getByRole('definition')
      .nth(['Finished', 'Running', 'Queued', 'Not scored'].indexOf(name));
  try {
    await start.click();
    await expect(page).toHaveURL(/\/run$/);
    await expect(badge('Running')).toBeVisible();
    await expect(page.getByText(/^Plan locked \d+ \w+ \d{4}, \d\d:\d\d$/)).toBeVisible();
    await expect(region(page, 'Trials').getByRole('term')).toHaveText([
      'Finished',
      'Running',
      'Queued',
      'Not scored',
    ]);
    await expect(count('Queued')).toHaveText('4');
    await expect(count('Finished')).toHaveText('0');
    await expect(page.getByText('Pass rates are hidden until all trials finish.')).toBeVisible();

    const concurrent = page.getByRole('form', { name: 'Concurrent trials' });
    await concurrent.getByLabel('Concurrent trials').fill('1');
    await concurrent.getByRole('button', { name: 'Update' }).click();
    await expect(region(page, 'Event log')).toContainText('From 4 to 1');
    // The plan is read, and nothing changes it.
    const tabs = page.getByRole('navigation', { name: 'Experiment' });
    await tabs.getByRole('link', { name: 'Plan' }).click();
    await expect(page.getByText(/^Plan locked /)).toBeVisible();
    await expect(page.getByLabel('Expected outcome')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeHidden();
    await expect(start).toBeHidden();
    await expect(region(page, 'Preset comparison')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Add config' })).toBeHidden();
    // A setting that was changed has no reset any more.
    await tabs.getByRole('link', { name: 'Settings' }).click();
    const trialsPerTask = page.getByRole('group', { name: 'Trials per main task', exact: true });
    await expect(trialsPerTask).toContainText('This experiment. Default: 5');
    await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0);

    await navigation.getByText('Experiments').click();
    const row = page.getByRole('row').filter({ hasText: 'Second model' });
    await expect(row.getByRole('cell')).toHaveText([
      'Model',
      'Running',
      '—',
      /Engineer$/,
      '$0.00',
      '—',
      'Duplicate',
    ]);
    await row.getByRole('link', { name: 'Second model' }).click();
    await expect(page).toHaveURL(/\/run$/);
  } finally {
    compose('unpause', 'orchestrator');
  }

  await expect(async () => {
    await page.reload();
    await expect(region(page, 'Event log')).toContainText('Spending cap reached', {
      timeout: 2000,
    });
  }).toPass({ timeout: 60000 });
  const budget = region(page, 'Budget');
  await expect(budget).toContainText('tokens of 10 token cap');
  await expect(budget).toContainText('%');
  await expect(page.getByRole('button', { name: 'Resume' })).toBeHidden();
  const cap = budget.getByRole('form', { name: 'New cap in tokens' });
  await cap.getByLabel('New cap in tokens').fill('1000000');
  await cap.getByRole('button', { name: 'Update' }).click();
  await expect(region(page, 'Event log')).toContainText('Spending cap changed');
  await expect(region(page, 'Event log')).toContainText('Resumed');
  await waitUntilCompleted(page);
  await expect(count('Finished')).toHaveText('4');
  await expect(count('Queued')).toHaveText('0');
  await expect(page.getByText('Pass rates are hidden')).toBeHidden();
  await navigation.getByText('Experiments').click();
  await expect(page).toHaveURL(/\/experiments$/);
  const row = page.getByRole('row').filter({ hasText: 'Second model' });
  await expect(async () => {
    await page.reload();
    await expect(row.getByRole('cell')).toHaveText(
      [
        'Model',
        'Completed',
        'No verdict, 1 main task',
        /Engineer$/,
        /^(Unknown|\$)/,
        /\d{4}/,
        'Duplicate',
      ],
      { timeout: 2000 },
    );
  }).toPass({ timeout: 30000 });
});

test('the Run tab lists what happened in the run, the newest first', async ({ page }) => {
  await openDraft(page, retries);
  await page.getByRole('button', { name: 'Lock plan and run' }).click();
  const rows = region(page, 'Event log').getByRole('row');
  await expect(rows.last()).toContainText(/\d+ \w+ \d{4}, \d\d:\d\d\s*Started/);

  await waitUntilCompleted(page);

  // The heads, the start and the end, one wait of two trials, and for each trial of the outage
  // three retries and then no score.
  await expect(rows).toHaveCount(1 + 2 + 1 + 2 * 4);
  await expect(rows.nth(1)).toContainText('Completed');
  await expect(rows.last()).toContainText('Started');
  await expect(rows.filter({ hasText: 'Rate limited' }).getByRole('cell').last()).toHaveText(
    /^\s*2 trials waited 2\d s for deepseek-v4-pro\s*$/,
  );
  const reason = 'The model could not be reached, for a reason that is not in the request.';
  const ofHouse = rows.filter({ hasText: `House config, Provider outage. ${reason}` });
  await expect(ofHouse.getByRole('cell').first()).toHaveText('Not scored');
  await expect(ofHouse.filter({ hasText: 'Retried' })).toHaveCount(3);

  await ofHouse.first().getByRole('link', { name: 'House config, Provider outage' }).click();
  await expect(page.getByRole('main')).toContainText('Not scored: provider fault');
});

test('the Run tab records the proxy pause and time away through automatic recovery', async ({
  page,
}) => {
  test.setTimeout(480_000);
  // Four trials with four faults each pass the browser platform's threshold of ten.
  // The canned model still answers the recovery probe.
  await openDraft(page, outage);
  await page.getByRole('button', { name: 'Lock plan and run' }).click();
  await expect(page).toHaveURL(/\/run$/);
  await waitUntilCompleted(page, 420_000);
  const events = region(page, 'Event log');
  await expect(events.getByRole('row').filter({ hasText: 'Paused' })).toContainText(
    'Proxy link not reachable',
  );
  await expect(events.getByRole('row').filter({ hasText: 'Resumed' })).toContainText(
    /Proxy link away for \d+ (s|min)/,
  );
});

test('a repeat previews its versions, requires acceptance and links both experiments', async ({
  page,
}) => {
  await openDraft(page, repeat);
  await page.getByRole('button', { name: 'Lock plan and run' }).click();
  await expect(page).toHaveURL(/\/run$/);
  await waitUntilCompleted(page);
  const original = page.url();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'admin');
  const limits = region(page, 'Experiment limits');
  const changeLimit = async (value: string) => {
    await limits.getByLabel('Concurrent trials').fill(value);
    await limits.getByRole('button', { name: 'Save limits' }).click();
    await expect(limits.getByRole('status')).toContainText('Saved as version');
  };
  const settings = page.getByRole('link', { name: 'Project settings' });
  await settings.click();
  const previous = await limits.getByLabel('Concurrent trials').inputValue();
  try {
    await changeLimit('2');
    await page.goto(original);
    const validity = page.getByRole('link', { name: 'Validity' });
    await validity.click();
    const card = region(page, 'Reproduce run');
    await expect(card).toContainText('Harness build');
    await expect(card).toContainText('Model entry');
    await expect(card).toContainText('Recall 01, second model only v1');
    await expect(card).toContainText('Cost estimate');
    await expect(card).toContainText('Not matched');
    const difference = '4 asked for, at most 2';
    await expect(card).toContainText(difference);
    const confirm = card.getByRole('button', { name: 'Confirm and run again' });
    await expect(confirm).toBeDisabled();
    await card.getByLabel('Accept the listed changes').check();
    await confirm.click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Repeat of Original recall' }),
    ).toBeVisible();
    await waitUntilCompleted(page);
    await validity.click();
    await expect(card).toContainText(difference);
    await page.getByRole('link', { name: 'Original recall', exact: true }).click();
    await expect(card.getByRole('link', { name: 'Repeat of Original recall' })).toBeVisible();
    await expect(card).toContainText(difference);
  } finally {
    await settings.click();
    await changeLimit(previous);
  }
});
