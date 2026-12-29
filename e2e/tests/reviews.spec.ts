import { expect, test, type Page, type APIResponse } from '@playwright/test';
import { signIn } from '../sign-in.js';

function field(value: unknown, key: string): string {
  if (value && typeof value === 'object') {
    for (const [name, item] of Object.entries(value))
      if (name === key && typeof item === 'string') return item;
  }
  throw new Error('Missing ' + key);
}
async function body(response: APIResponse): Promise<unknown> {
  expect(response.ok()).toBe(true);
  return response.json();
}
function named(rows: unknown, name: string): unknown {
  if (!Array.isArray(rows)) throw new Error('Expected a list');
  return rows.find((r: unknown) => field(r, 'name') === name);
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function setup(admin: Page) {
  await signIn(admin, 'admin');
  const tasks = admin
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Task Sets', exact: true });
  await expect(tasks).toBeVisible();
  const base = (await tasks.getAttribute('href'))?.replace(/\/tasks$/, '') ?? '';
  const api = '/api' + base;
  const request = admin.request;
  const modelEntryId = field(
    named(await body(await request.get('/api/judges')), 'mistral-5-nano'),
    'modelEntryId',
  );
  for (const job of ['ai_reviewer', 'judge']) {
    await body(
      await request.put('/api/model-assignments/' + job, {
        data: job === 'judge' ? { modelEntryId, reason: 'Review examples' } : { modelEntryId },
      }),
    );
  }
  async function create(key: string, reviewMode: string) {
    const row = await body(
      await request.post(api + '/tasks', {
        data: {
          key,
          name: key,
          taskSetId: base.slice('/projects/'.length),
          tags: { focus: 'Totals', measures: 'control' },
          reviewMode,
        },
      }),
    );
    return api + '/tasks/' + field(row, 'taskId');
  }
  async function send(
    task: string,
    script: string,
    basedOnVersionId: string | null = null,
    reasoning = 'Check the total',
    rubric = false,
  ) {
    const prompt =
      (script === 'review-clear' ? 'Return 42' : 'Give 42') +
      (script ? ' [canned-model: ' + script + ']' : '');
    const data = rubric
      ? {
          steps: [
            {
              prompt: prompt + ' and show the date',
              answer: { finalAnswer: '42' },
              checks: [{ name: '42', type: 'final_answer_equals', expected: '42' }],
            },
          ],
          answer: { finalAnswer: '42', goodReplies: ['42'], badReplies: ['41'] },
          reasoning,
          criteria: [
            {
              id: 'sum',
              text: 'Exact sum',
              passExample: '42',
              failExample: '41',
              required: true,
              weight: 1,
            },
          ],
        }
      : {
          steps: [
            {
              prompt,
              reasoning,
              answer: { finalAnswer: '42' },
              checks: [{ name: 'Give 42', type: 'final_answer_equals', expected: '42' }],
            },
          ],
        };
    await body(await request.put(task + '/draft', { data }));
    const versionId = field(
      await body(
        await request.post(task + '/versions', {
          data: { basedOnVersionId, note: 'Check wording' },
        }),
      ),
      'versionId',
    );
    const version = api + '/task-versions/' + versionId;
    await body(await request.post(version + '/validation'));
    await expect
      .poll(async () => field(await body(await request.get(version + '/validation')), 'state'), {
        timeout: 90000,
      })
      .toBe('passed');
    if (rubric) {
      await body(
        await request.post(task + '/test-replies', {
          data: {
            replies: ['42', '42 or 41', 'Total 42', '42.0', '41'].map((reply) => ({
              reply,
              good: reply !== '41',
            })),
          },
        }),
      );
      const tests = version + '/rubric-tests';
      const estimateId = field(
        await body(await request.post(tests + '/estimate', { data: {} })),
        'estimateId',
      );
      await body(await request.post(tests, { data: { estimateId } }));
      await expect
        .poll(
          async () => {
            const rows = await body(await request.get(tests));
            return Array.isArray(rows) && field(rows[0], 'state');
          },
          { timeout: 90000 },
        )
        .toBe('completed');
    }
    const eligible = await body(await request.get(task + '/reviewers'));
    if (!eligible || typeof eligible !== 'object' || !('reviewers' in eligible))
      throw new Error('Missing reviewers');
    const reviewerId = field(named(eligible.reviewers, 'Reviewer'), 'id');
    const review = await body(await request.post(version + '/reviews', { data: { reviewerId } }));
    return { url: base + '/reviews/' + field(review, 'id'), versionId };
  }
  return { send, create, base };
}
async function approve(page: Page) {
  for (const name of ['Prompt clarity', 'Scoring precision', 'Prompt and scoring alignment']) {
    const choice = page
      .getByRole('group', { name, exact: true })
      .getByRole('button', { name: 'Approve' });
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
  }
}
test('a Reviewer decides each item, carries answers into a revision and declines it', async ({
  page,
  browser,
}) => {
  test.setTimeout(300000);
  const admin = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  try {
    const { send, create, base } = await setup(admin);
    const task = await create('REVIEW-BOTH', 'ai_and_human');
    const first = await send(task, 'review-problem');
    const human = await send(await create('REVIEW-RETURN', 'human_only'), '');
    await admin.goto(base + '/dashboard');
    await expect(
      admin
        .getByRole('region', { name: 'Pending actions' })
        .getByRole('link', { name: /REVIEW-RETURN/ }),
    ).toHaveAttribute('href', human.url);
    await signIn(page, 'reviewer');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await page.goto(base + '/tasks');
    await page.getByRole('link', { name: 'Reviews', exact: true }).click();
    const row = page.getByRole('row').filter({ hasText: 'REVIEW-BOTH' });
    await expect(row).toContainText('AI + human');
    await expect(row).toContainText('Project tasks');
    await expect(row.getByRole('cell').nth(2)).not.toBeEmpty();
    await row.getByRole('link', { name: 'REVIEW-BOTH', exact: true }).click();
    await expect(page.getByText('4 decisions remaining')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Project tasks', exact: true })).toBeVisible();
    await expect(page.getByText('Prompt: “Give 42”')).toBeVisible();
    for (const name of ['Prompt', 'Reference solution', 'Graders', 'Validation'])
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    const others = page.getByRole('region', { name: 'Other assigned reviews' });
    await expect(others.getByRole('columnheader')).toHaveText(['Task', 'Review mode', 'Assigned']);
    await expect(others.getByRole('link', { name: 'REVIEW-RETURN, version 1' })).toHaveAttribute(
      'href',
      human.url,
    );
    await expect(others).not.toContainText('REVIEW-BOTH');
    await approve(page);
    await button(page, 'Complete review').click();
    await expect(page.getByText(/Decide on item 1.*Specify units/)).toBeVisible();
    await button(page, 'Keep as is').click();
    await button(page, 'Accept version 1').click();
    await expect(page.getByText(/checked by AI, approved by Reviewer/)).toBeVisible();
    const next = await send(task, 'review-problem', first.versionId, 'Use the new total');
    await page.goto(next.url);
    await expect(
      page.getByText(/Changes submitted by .+ Review mode: AI \+ human\./),
    ).toBeVisible();
    const changes = page.getByRole('region', { name: 'Changes', exact: true });
    await expect(changes).toContainText('Check the total');
    await expect(changes).toContainText('Use the new total');
    await expect(page.getByText('Approved in version 1')).toHaveCount(2);
    await expect(page.getByText(/1 decision remaining/)).toBeVisible();
    await button(page, 'View full task').click();
    const prompt = page.getByRole('region', { name: 'Prompt', exact: true });
    await expect(
      prompt.getByText('Give 42 [canned-model: review-problem]', { exact: true }),
    ).toBeVisible();
    const limits = page.getByRole('region', { name: 'Purpose', exact: true });
    await limits.getByText('Network and limits', { exact: true }).click();
    await expect(limits).toContainText('Network policy');
    await expect(limits).not.toContainText('Give 42 [canned-model: review-problem]');
    await button(page, 'Decline review').click();
    await expect(button(page, 'Confirm decline')).toBeDisabled();
    await page.getByLabel('Reason for declining').fill('Away');
    await button(page, 'Confirm decline').click();
    await expect(page.getByText(/Declined\. Away/)).toBeVisible();
  } finally {
    await admin.close();
  }
});

test('a Reviewer requests two changes and the Author replies and submits the revision', async ({
  page,
  browser,
}) => {
  test.setTimeout(300000);
  const admin = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  try {
    await signIn(page, 'reviewer');
    const { send, create } = await setup(admin);
    const human = await send(await create('REVIEW-HUMAN', 'human_only'), '');
    await page.goto(human.url);
    await expect(page.getByText(/Submitted by .+ Review mode: human only\./)).toBeVisible();

    await expect(page.getByText('AI has not looked at this task.')).toBeVisible();
    await page
      .getByRole('group', { name: 'Prompt clarity' })
      .getByRole('button', { name: 'Request change' })
      .click();
    await expect(button(page, 'Save change')).toBeDisabled();
    await page.getByLabel('Requested change').fill('State the currency');
    await page.getByLabel('Original text').fill('Give 42');
    await page.getByLabel('Suggested text').fill('Give 42 dollars');
    await button(page, 'Save change').click();
    await expect(page.getByText('2 decisions remaining')).toBeVisible();
    for (const name of ['Scoring precision', 'Prompt and scoring alignment']) {
      const choice = page.getByRole('group', { name }).getByRole('button', { name: 'Approve' });
      await choice.click();
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
    }
    await button(page, 'Add issue').click();
    await page.getByLabel('Requested change').fill('Clarify purpose');
    await page.getByLabel('Task part').selectOption('reasoning');
    await page.getByLabel('Original text').fill('Check the total');
    await page.getByLabel('Suggested text').fill('Check the dollar total');
    await button(page, 'Save issue').click();
    await button(page, 'Return with 2 changes').click();
    await expect(page.getByText('Changes requested', { exact: true })).toBeVisible();
    await expect(page.getByText('Approved by Reviewer.')).toHaveCount(2);
    await admin.goto(human.url);
    await expect(admin.getByText('2 changes requested')).toBeVisible();
    await expect(admin.getByText('Version 1, reviewed by Reviewer')).toBeVisible();
    await expect(admin.getByText('State the currency')).toBeVisible();
    await expect(admin.getByText('Clarify purpose')).toBeVisible();
    await expect(admin.getByRole('region', { name: 'Accepted' })).toContainText(
      'Scoring precision',
    );
    await admin.getByLabel('Reply to Reviewer').fill('Using USD');
    await button(admin, 'Reply').click();
    await expect(admin.getByText(/Using USD/)).toBeVisible();
    await admin.getByLabel('Suggested text for version 2').first().fill('Give 42 USD');
    await button(admin, 'Apply change').first().click();
    await expect(admin.getByText('Applied to the private draft.')).toHaveCount(1);
    await admin.reload();
    await expect(button(admin, 'Submit version 2')).toBeEnabled();
    await expect(admin.getByLabel('Suggested text for version 2').first()).toHaveValue(
      'Give 42 USD',
    );
    await admin.getByLabel('Suggested text for version 2').last().fill('Check the total in USD');

    await button(admin, 'Submit version 2').click();
    // Nothing was accepted yet, so the whole task is reviewed, with what changed beside it.
    const submitted = admin.getByRole('region', { name: 'Changes since version 1', exact: true });
    await expect(submitted).toContainText('Give 42 USD', { timeout: 90000 });
    await expect(submitted).toContainText('Check the total in USD');
    await expect(submitted.locator('ins')).toHaveText(['USD', 'in USD']);
    await expect(admin.getByRole('heading', { name: 'Prompt', exact: true })).toBeVisible();
    await expect(admin.getByText(/version 2 \/ Review/)).toBeVisible({ timeout: 90000 });
    await expect(admin.getByRole('region', { name: 'Prompt', exact: true })).toContainText(
      'Give 42 USD',
    );
    await expect(admin.getByRole('region', { name: 'Purpose', exact: true })).toContainText(
      'Check the total in USD',
    );
    await expect(admin.getByText(/Review mode: human only\./)).toBeVisible();
  } finally {
    await admin.close();
  }
});

test('a Reviewer links missing rubric evidence and sees the Author withdraw the review', async ({
  page,
  browser,
}) => {
  test.setTimeout(300000);
  const admin = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  try {
    await signIn(page, 'reviewer');
    const { send, create, base } = await setup(admin);
    const flagged = await send(
      await create('REVIEW-FLAGS', 'human_only'),
      'judge-total',
      null,
      'Check the sum',
      true,
    );
    await page.goto(flagged.url);
    const rubricTable = page.getByRole('region', { name: 'Rubric', exact: true });
    await expect(rubricTable.getByRole('columnheader')).toHaveText([
      'Criterion',
      'Weight',
      'Source',
    ]);
    await rubricTable.getByText('Examples').click();
    await expect(rubricTable.getByText('Pass: 42')).toBeVisible();
    await expect(page.getByText('Marked both ways', { exact: true })).toBeVisible();
    await expect(page.getByText('Unlinked criterion')).toBeVisible();
    await expect(page.getByText(/No grader scores “show the date”/)).toBeVisible();
    const unscored = page.getByRole('group', { name: /No grader scores “show the date”/ });
    await button(page, 'Add link').first().click();
    await page.getByLabel('Words that ask for it').fill('Return the sum');
    await button(page, 'Save link').click();
    await expect(page.getByText(/These words are not in the prompt/)).toBeVisible();
    await page.getByLabel('Words that ask for it').fill('Give 42');
    await button(page, 'Save link').click();
    await expect(page.getByText('Unlinked criterion')).toHaveCount(0);
    await expect(rubricTable.getByText('Prompt: “Give 42”')).toBeVisible();
    await unscored.getByRole('button', { name: 'Add link' }).click();
    await expect(unscored.getByLabel('Words that ask for it')).toHaveValue('show the date');
    const saveLink = unscored.getByRole('button', { name: 'Save link' });
    await expect(saveLink).toBeDisabled();
    await unscored
      .getByRole('combobox', { name: 'Scored by' })
      .selectOption({ label: 'Exact sum' });
    await saveLink.click();
    await expect(unscored).toHaveCount(0);
    await admin.goto(base + '/tasks/' + flagged.versionId);
    await expect(admin.getByRole('link', { name: 'Open review' })).toHaveAttribute(
      'href',
      flagged.url,
    );
    await admin.getByRole('link', { name: 'Versions', exact: true }).click();
    await expect(admin.getByRole('row', { name: /Judge consistency/ })).toContainText(
      '0 of 1 criteria',
    );
    await admin.goto(flagged.url);
    await expect(button(admin, 'Approve')).toHaveCount(0);
    await button(admin, 'Share').click();
    await expect(admin.getByRole('dialog', { name: 'Share review by email' })).toBeVisible();
    await admin.keyboard.press('Escape');
    await button(admin, 'Withdraw').click();
    await expect(page.getByText(/author withdrew this review/)).toBeVisible();
    await expect(button(page, 'Approve')).toHaveCount(0);
  } finally {
    await admin.close();
  }
});

test('an admin saves the starting review mode and incomplete review policy', async ({ page }) => {
  test.setTimeout(240000);
  const { base } = await setup(page);
  await page.goto(base + '/settings');
  const card = page.getByRole('region', { name: 'Review', exact: true });
  const mode = card.getByRole('combobox', { name: 'Starting mode', exact: true });
  const policy = card.getByRole('combobox', { name: 'Incomplete review' });
  await expect(card.getByRole('link', { name: 'mistral-5-nano' })).toHaveAttribute(
    'href',
    '/models#assignments',
  );
  const prior = await mode.inputValue();
  const incomplete = await policy.inputValue();
  try {
    await mode.selectOption('ai_only');
    await policy.selectOption('warn');
    await button(page, 'Save review settings').click();
    await expect(card.getByText('Review settings saved.')).toBeVisible();
    await page.reload();
    await expect(mode).toHaveValue('ai_only');
    await expect(policy).toHaveValue('warn');
  } finally {
    await page.request.put('/api' + base + '/review-policy', {
      data: { startingMode: prior, incompleteReview: incomplete },
    });
  }
});

test('an Author retries a failed AI review', async ({ page }) => {
  test.setTimeout(240000);
  const { send, create } = await setup(page);
  const failed = await send(await create('REVIEW-RETRY', 'ai_only'), 'review-retry');
  await page.goto(failed.url);
  await expect(page.getByText(/did not answer in the form a review needs/)).toBeVisible();
  await page.getByRole('link', { name: 'Task Sets', exact: true }).first().click();
  await expect(page.getByRole('row', { name: /REVIEW-RETRY/ })).toContainText('AI review failed');
  await page.goBack();
  await button(page, 'Retry AI review').click();
  await expect(page.getByText(/Version 1 accepted, checked by AI/)).toBeVisible();
});

test('an Author applies an AI suggestion to a private draft and submits version 2', async ({
  page,
}) => {
  test.setTimeout(240000);
  const { send, create } = await setup(page);
  const fix = await send(await create('REVIEW-APPLY', 'ai_only'), 'review-problem');
  await page.goto(fix.url);
  await expect(page.getByText('1 issue found', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Graders' }).getByRole('columnheader')).toHaveText([
    'Grader',
    'Target',
  ]);
  await page.getByRole('link', { name: 'Change review mode' }).click();
  await expect(page.getByRole('button', { name: 'AI only', exact: true })).toBeFocused();
  await page.goBack();
  await expect(page.getByText(/mistral-5-nano, .+, \$0\.01$/)).toBeVisible();
  await expect(page.getByText('Specify units')).toHaveCount(1);
  await page
    .getByRole('group', { name: 'Specify units' })
    .getByRole('button', { name: 'Apply change' })
    .click();
  await expect(page.getByText('Applied to the private draft.')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Apply change')).toHaveCount(0);

  await button(page, 'Submit version 2').click();
  await expect(page.getByRole('region', { name: 'Prompt', exact: true })).toContainText(
    'Give 42 dollars [canned-model: review-problem]',
    { timeout: 90000 },
  );
  await expect(page.getByText(/Review mode: AI only\./)).toBeVisible();
});

test('an Author fixes an unlinked grader manually and submits version 2', async ({ page }) => {
  test.setTimeout(240000);
  const { send, create } = await setup(page);
  const manual = await send(await create('REVIEW-MANUAL', 'ai_only'), 'review-clear');
  await page.goto(manual.url);
  await expect(page.getByText('Unlinked grader')).toBeVisible();
  await expect(button(page, 'Apply change')).toHaveCount(0);
  await page.getByRole('link', { name: 'Edit draft' }).click();
  await page.getByLabel('Step prompt').fill('Give 42 [canned-model: review-clear]');
  await button(page, 'Save draft').click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await page.goto(manual.url);
  await button(page, 'Submit version 2').click();
  await expect(page.getByText(/Version 2 accepted, checked by AI/)).toBeVisible({
    timeout: 90000,
  });
});

test('a dismissed AI issue keeps its reason on the task and trial', async ({ page }) => {
  test.setTimeout(240000);
  const { send, create, base } = await setup(page);
  const dismiss = await send(await create('REVIEW-DISMISS', 'ai_only'), 'review-problem');
  await page.goto(dismiss.url);
  await button(page, 'Dismiss issue').click();
  await expect(button(page, 'Dismiss and accept')).toBeDisabled();
  await expect(page.getByText(/reason appears with the issue on results/)).toBeVisible();
  await page.getByLabel('Reason for dismissal').fill('No currency requested');
  await button(page, 'Dismiss and accept').click();
  const label = 'checked by AI, 1 issue dismissed by the author';
  await expect(page.getByText('Version 1 accepted, ' + label, { exact: false })).toBeVisible();
  await page.goto(base + '/tasks');
  const row = page.getByRole('row').filter({ hasText: 'REVIEW-DISMISS' });
  await expect(row).toContainText(label, { ignoreCase: true });
  await expect(row).toContainText('Specify units: No currency requested');
  await page.goto(base + '/tasks/' + dismiss.versionId);
  await expect(page.getByRole('link', { name: label })).toBeVisible();
  await expect(button(page, 'Send for review')).toHaveCount(0);
  await page.getByLabel('Model config version', { exact: true }).selectOption('House model v1');
  await page.getByLabel('Harness config version', { exact: true }).selectOption('House harness v1');
  await button(page, 'Start trial').click();
  await expect(page.getByRole('heading', { name: /Trial \d+/ })).toBeVisible();
  await expect(page.getByRole('link', { name: label })).toBeVisible();
  await expect(page.getByText('Specify units: No currency requested')).toBeVisible();
});

test('two changes to the same words stay apart, and an engineer sees how each check ended', async ({
  page,
  browser,
}) => {
  test.setTimeout(180000);
  const baseURL = process.env['PLATFORM_URL'] ?? '';
  const admin = await browser.newPage({ baseURL });
  const engineer = await browser.newPage({ baseURL });
  try {
    const { send, create } = await setup(admin);
    const { url } = await send(await create('REVIEW-SAME-WORDS', 'human_only'), '');
    await signIn(page, 'reviewer');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await page.goto(url);
    for (const currency of ['dollars', 'euros']) {
      await button(page, 'Add issue').click();
      await page.getByLabel('Requested change').fill('Say ' + currency);
      await page.getByLabel('Original text').fill('Give 42');
      await page.getByLabel('Suggested text').fill('Give 42 ' + currency);
      await button(page, 'Save issue').click();
      await expect(button(page, 'Add issue')).toBeVisible();
    }
    await approve(page);
    await button(page, 'Return with 2 changes').click();
    await expect(page.getByText('Changes requested', { exact: true })).toBeVisible();
    await admin.goto(url);
    const cards = admin.getByRole('region', { name: /^\d\. / });
    const accepted = admin.getByRole('region', { name: 'Accepted' });
    await expect(accepted).toContainText('Scoring precision');
    await expect(accepted).not.toContainText('Prompt clarity');
    await cards.first().getByRole('button', { name: 'Apply change' }).click();
    await expect(cards.first()).toContainText('Applied to the private draft.');
    for (const reload of [false, true]) {
      if (reload) await admin.reload();
      await expect(cards.last()).toContainText('Change 1 already put “Give 42 dollars”');
      await expect(cards.last().getByRole('textbox')).toHaveValue('Give 42 euros');
    }
    await cards.last().getByRole('button', { name: 'Apply change' }).click();
    await expect(cards.last()).toContainText('Applied to the private draft.');
    await expect(cards.first()).toContainText('Change 2 already put “Give 42 euros”');
    await signIn(engineer, 'engineer');
    const tasks = engineer
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Task Sets', exact: true });
    await expect(tasks).toBeVisible();
    await engineer.goto(url);
    await expect(engineer.getByText(/Answers are hidden from your role/)).toBeVisible();
    const checklist = engineer.getByRole('region', { name: 'Review checklist' });
    await expect(checklist.getByRole('listitem')).toHaveText([
      /Prompt clarity.*Change requested/,
      /Scoring precision.*Approved/,
      /alignment.*Approved/,
    ]);
    await expect(checklist).toContainText('Reviewer');
    await expect(tasks).toHaveAttribute('aria-current', 'page');
  } finally {
    await admin.close();
    await engineer.close();
  }
});
