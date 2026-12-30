import { randomBytes } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { mailIds, mailText } from '../mail.js';
import { signIn } from '../sign-in.js';
import { createDraft } from '../experiment-screen.js';

test.use({ trace: 'off' });
test.setTimeout(90000);
const password = () => randomBytes(20).toString('hex');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const account = (page: Page) =>
  page.getByRole('group', { name: 'Account' }).getByRole('link', { name: /^Account of/ });
const request = (page: Page, email: string) =>
  page
    .getByRole('list', { name: 'Access requests' })
    .getByRole('listitem')
    .filter({ hasText: email });

async function mailPath(address: string, subject: string, path: string, earlier?: string[]) {
  const text = await mailText(address, subject, earlier);
  const found = new RegExp('/' + path + '/[\\w-]+').exec(text);
  if (!found) throw new Error('Missing page link');
  return found[0];
}

async function openPeople(page: Page) {
  await signIn(page, 'admin');
  await link(page, 'People').click();
  await expect(heading(page, 'Invite member')).toBeVisible();
}
async function invite(page: Page, email: string, role: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Role', { exact: true }).selectOption({ label: role });
  await button(page, 'Send invitation').click();
  await expect(
    page.getByRole('dialog').getByRole('textbox', { name: 'Invitation link', exact: true }),
  ).toBeVisible();
}
test('confirmed sign-up waits for approval, then changes personal details and resets a password', async ({
  page,
  browser,
}) => {
  const email = 'approval@test.example';
  const next = 'updated@test.example';
  const original = password();
  await page.goto('/sign-in');
  await link(page, 'Request access').press('Enter');
  await page.getByLabel('Name').fill('Uma');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(original);
  await button(page, 'Create account').click();
  await expect(page.getByRole('status')).toContainText('Check your email');
  const path = await mailPath(email, 'Email confirmation', 'confirm-email');
  await page.goto(path);
  await page.getByLabel('Password').fill(original);
  await button(page, 'Confirm email').click();
  await expect(heading(page, 'Access pending')).toBeVisible();
  await expect(page.getByText(/Awaiting approval since/)).toBeVisible();
  await expect(page.getByText(/Admins notified/)).toContainText('Mara');
  const admin = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  await openPeople(admin);
  const row = admin.getByRole('row').filter({ hasText: email });
  await request(admin, email).getByRole('button', { name: 'Assign role' }).click();
  await admin.getByLabel('Engineer').check();
  await button(admin, 'Save roles').click();
  await expect(row).toContainText('Active');
  await button(page, 'Check access').click();
  await expect(heading(page, 'Dashboard')).toBeVisible();
  await account(page).click();
  await page.getByLabel('Name', { exact: true }).fill('Uma Lee');
  await button(page, 'Save name').click();
  await expect(account(page)).toContainText('Uma Lee');
  await page.getByLabel('New email').fill(next);
  await button(page, 'Change email').click();
  await expect(page.getByText(/Awaiting confirmation/)).toContainText(next);
  await page.goto(await mailPath(next, 'Email confirmation', 'confirm-email'));
  await expect(page.getByText(/Current email/)).toContainText(next);
  await page.getByLabel('Current password').fill(original);
  await page.getByLabel('New password').fill(password());
  await button(page, 'Change password').click();
  await expect(page.getByRole('status')).toContainText('Password changed');
  await button(page, 'Sign out').click();
  await link(page, 'Forgot password').click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await page.getByLabel('Email').fill(next);
  await button(page, 'Send reset link').click();
  await expect(page.getByRole('status')).toContainText('Check your email');
  await page.goto(await mailPath(next, 'Password reset', 'reset-password'));
  await page.getByLabel('New password').fill(password());
  await button(page, 'Save and continue').click();
  await expect(heading(page, 'Dashboard')).toBeVisible();
  await page.goto(path);
  await expect(button(page, 'Send new confirmation')).toBeVisible();
  await admin.reload();
  const updated = admin.getByRole('row').filter({ hasText: next });
  await updated.getByRole('button', { name: 'Deactivate' }).click();
  await expect(admin.getByText(/Open reviews/)).toBeVisible();
  await expect(admin.getByText(/Owned work/)).toBeVisible();
  await button(admin, 'Confirm deactivation').click();
  await updated.getByRole('button', { name: 'Reactivate' }).click();
  await expect(updated.getByRole('button', { name: 'Deactivate' })).toBeVisible();
  await admin.close();
});

test('an invitation reaches only the address it was sent to', async ({ page }) => {
  const email = 'mailbox@test.example';
  await openPeople(page);
  for (const to of [email, 'second-' + email]) {
    await invite(page, to, 'Author');
    await button(page, 'Close').click();
  }
  // The later one has the first address as its ending.
  await page.goto(await mailPath(email, 'Invitation to Goblet of Fire', 'invitation'));
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(email);
});

for (const role of ['Author', 'Reviewer', 'Decision maker']) {
  test('invitation grants only ' + role + ' access', async ({ page }) => {
    const email = role.toLowerCase().replace(' ', '-') + '-invite@test.example';
    await openPeople(page);
    await invite(page, email, role);
    await page.goto(await mailPath(email, 'Invitation to Goblet of Fire', 'invitation'));
    await page.getByLabel('Name').fill('Invited ' + role);
    await page.getByLabel('New password').fill(password());
    await button(page, 'Save and continue').press('Enter');
    await expect(heading(page, role === 'Reviewer' ? 'Tasks' : 'Dashboard')).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByText('Setup')).toHaveCount(0);
    await expect(nav.getByText('Models')).toHaveCount(role === 'Author' ? 1 : 0);
    await expect(nav.getByText('Reviews')).toHaveCount(role === 'Reviewer' ? 1 : 0);
    for (const name of ['Chat', 'Playground'])
      await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(1);
    for (const name of [
      'Model Configs',
      'Harness Configs',
      'Chat Deployments',
      'API Deployments',
      'Experiments',
    ])
      await expect(link(page, name)).toHaveCount(role === 'Reviewer' ? 0 : 1);
    if (role !== 'Reviewer') {
      await link(page, 'Experiments').click();
      await expect(heading(page, 'Experiments')).toBeVisible();
      await expect(button(page, 'New experiment')).toHaveCount(0);
    }
    await link(page, 'People').click();
    await expect(heading(page, 'Members')).toBeVisible();
    await expect(heading(page, 'Invite member')).toHaveCount(0);
    await link(page, 'Task Sets').click();
    await link(page, 'Order total').click();
    await expect(button(page, 'Share')).toBeVisible();
    await expect(button(page, 'Start trial')).toHaveCount(0);
    await page.goto('/setup');
    await expect(heading(page, 'Permission required')).toBeVisible();
    await expect(page.getByText(/Mara/)).toBeVisible();
    await expect(heading(page, 'Email server')).toHaveCount(0);
    await button(page, 'Request access').click();
    await expect(page.getByRole('status')).toContainText('Access requested');
  });
}

test('an admin replaces and cancels invitations and cannot remove the last admin', async ({
  page,
}) => {
  await openPeople(page);
  await expect(page.getByText(/Last admin, cannot be removed/)).toBeVisible();
  const email = 'cancelled@test.example';
  await invite(page, email, 'Admin, everywhere');
  const issued = page
    .getByRole('dialog')
    .getByRole('textbox', { name: 'Invitation link', exact: true });
  const original = new URL(await issued.inputValue()).pathname;
  await button(page, 'Close').click();
  const entry = page.getByRole('row').filter({ hasText: email });
  await entry.getByRole('button', { name: 'Send again' }).click();
  await expect(page.getByRole('dialog', { name: 'Invitation queued' })).toBeVisible();
  const replacement = new URL(await issued.inputValue()).pathname;
  await button(page, 'Copy link').click();
  await expect(page.getByRole('status')).toContainText(/copied|manually/i);
  await button(page, 'Close').click();
  await entry.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('status')).toContainText('Invitation cancelled');
  await expect(entry).toHaveCount(0);
  await expect(page.getByText('Invitation cancelled.')).toBeInViewport();
  await page.goto(original);
  await expect(page.getByRole('alert')).toContainText('Ask Mara');
  await page.goto(replacement);
  await expect(page.getByRole('alert')).toContainText('Invitation cancelled');
});

test('a shared task opens at its exact version after sign-in', async ({ page }) => {
  await signIn(page, 'engineer');
  await link(page, 'Task Sets').click();
  await link(page, 'Order total').click();
  await button(page, 'Share').click();
  const path = new URL(page.url()).pathname;
  const recipient = process.env['ADMIN_EMAIL'] ?? '';
  const option = page.getByRole('option').filter({ hasText: recipient });
  await page.getByLabel('Recipient').selectOption((await option.getAttribute('value')) ?? '');
  await page.getByLabel('Message').fill('Check the task wording.');
  const earlier = await mailIds(recipient, 'Page shared with you');
  await button(page, 'Send email').click();
  await expect(page.getByRole('dialog')).toContainText('Email sent.');
  await button(page, 'Close').click();
  await button(page, 'Sign out').click();
  await expect(heading(page, 'Sign in')).toBeVisible();
  const shared = await mailPath(
    recipient,
    'Page shared with you',
    'projects/[\\w-]+/tasks',
    earlier,
  );
  expect(shared).toBe(path);
  await page.goto(shared);
  await page.getByLabel('Email').fill(recipient);
  await page.getByLabel('Password').fill(process.env['ADMIN_PASSWORD'] ?? '');
  await button(page, 'Sign in').click();
  await expect(page).toHaveURL(path);
  await expect(heading(page, 'Order total')).toBeVisible();
});

test('sign-up policy, account limits and paused sign-in apply to a visitor', async ({
  page,
  browser,
}) => {
  await openPeople(page);
  const visitor = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  const mode = page.getByLabel('Allowed sign-ups', { exact: true });
  const tries = page.getByLabel('Sign-in tries per account');
  const original = await tries.inputValue();
  const save = async () => {
    await button(page, 'Save account settings').click();
    await expect(page.getByText('Account settings saved.')).toBeVisible();
  };
  try {
    await mode.selectOption('invitation_only');
    await tries.fill('1');
    await save();
    await visitor.goto('/sign-up');
    await expect(visitor.getByText(/by invitation only/)).toBeVisible();
    await expect(button(visitor, 'Create account')).toHaveCount(0);
    await link(visitor, 'Sign in').click();
    await visitor.getByLabel('Email').fill('unknown-pause@test.example');
    await visitor.getByLabel('Password').fill(password());
    await button(visitor, 'Sign in').click();
    await expect(visitor.getByRole('alert')).toContainText('Incorrect email or password');
    await button(visitor, 'Sign in').click();
    await expect(visitor.getByRole('alert')).toContainText('Sign-in is paused');
    await mode.selectOption('email_domains');
    await page.getByLabel(/Email domains, separated/).fill('test.example');
    await save();
    await visitor.goto('/sign-up');
    await visitor.getByLabel('Name').fill('Request');
    await visitor.getByLabel('Email').fill('request@other.example');
    await visitor.getByLabel('Password').fill(password());
    await button(visitor, 'Create account').click();
    await expect(visitor.getByRole('alert')).toContainText('domain cannot sign up');
  } finally {
    await mode.selectOption('open_with_approval');
    await tries.fill(original);
    await save();
    await visitor.close();
  }
});

test('Setup reports mail errors, retries a shared message and tests the restored server', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const mail = page.getByRole('region', { name: 'Email server' });
  const port = mail.getByLabel('Port');
  const saved = await port.inputValue();
  const save = async (value: string) => {
    await port.fill(value);
    await mail.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(mail.getByText('Email server saved.')).toBeVisible();
  };
  const testServer = async () => {
    await mail.getByLabel('Test recipient').fill('mail-test@test.example');
    await button(page, 'Send test email').click();
  };
  try {
    await save('1');
    await testServer();
    await expect(mail.getByRole('alert')).toContainText(/refused/i);
    await link(page, 'Task Sets').click();
    await link(page, 'Order total').click();
    await button(page, 'Share').click();
    const recipient = page.getByRole('option').filter({ hasText: 'reviewer@test.example' });
    await page.getByLabel('Recipient').selectOption((await recipient.getAttribute('value')) ?? '');
    await button(page, 'Send email').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Delivery failed');
  } finally {
    await page.goto('/setup');
    await save(saved);
  }
  await expect(mail.getByLabel('Password')).toHaveValue('');

  const row = page
    .getByRole('region', { name: 'Emails' })
    .getByRole('row')
    .filter({ hasText: 'reviewer@test.example' })
    .filter({ hasText: 'shared page' })
    .first();
  const retry = row.getByRole('button', { name: 'Send again' });
  await retry.click();
  await testServer();
  await expect(mail.getByText('Test email sent.')).toBeVisible();
  await expect(row).toContainText('Sent', { timeout: 30000 });
});

test('an admin edits roles and hands an experiment over before deactivation', async ({
  page,
  browser,
}) => {
  await openPeople(page);
  const email = 'handover@test.example';
  await page.getByLabel('Invitation project').selectOption({ label: 'Other project' });
  await invite(page, email, 'Engineer');
  const member = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  await member.goto(
    new URL(
      await page
        .getByRole('dialog')
        .getByRole('textbox', { name: 'Invitation link', exact: true })
        .inputValue(),
    ).pathname,
  );
  await member.getByLabel('Name').fill('Eli');
  await member.getByLabel('New password').fill(password());
  await button(member, 'Save and continue').click();
  await link(member, 'Experiments').click();
  await createDraft(member, 'Hand-over draft');
  await expect(heading(member, 'Hand-over draft')).toBeVisible();
  await button(page, 'Close').click();
  await page.getByLabel('Project', { exact: true }).selectOption({ label: 'Other project' });
  const row = page.getByRole('row').filter({ hasText: email });
  await row.getByRole('button', { name: 'Edit roles' }).click();
  await page.getByRole('checkbox', { name: 'Engineer' }).uncheck();
  await page.getByRole('checkbox', { name: 'Author' }).check();
  await button(page, 'Save roles').click();
  await expect(row).toContainText('Author');
  await member.reload();
  await expect(heading(member, 'Hypothesis')).toBeVisible();
  await expect(button(member, 'Save draft')).toHaveCount(0);
  await member
    .getByRole('navigation', { name: 'Experiment' })
    .getByRole('link', { name: 'Settings' })
    .click();
  await expect(member.getByText('Confidence level', { exact: true })).toBeVisible();
  await member.close();
  await row.getByRole('button', { name: 'Deactivate' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Hand-over draft/).check();
  await dialog.getByLabel('Hand over to').selectOption({ index: 1 });
  await button(page, 'Hand over selected work').click();
  await expect(dialog.getByText('Hand-over complete.')).toBeVisible();
  await expect(dialog.getByText('Owned work (0)')).toBeVisible();
  await button(page, 'Confirm deactivation').click();
  await expect(row).toContainText('Deactivated');
});

test('an admin can decline a pending request', async ({ page }) => {
  const email = 'declined@test.example';
  const original = password();
  await page.goto('/sign-up');
  await page.getByLabel('Name').fill('Lee');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(original);
  await button(page, 'Create account').click();
  await page.goto(await mailPath(email, 'Email confirmation', 'confirm-email'));
  await page.getByLabel('Password').fill(original);
  await button(page, 'Confirm email').click();
  await button(page, 'Sign out').click();
  await expect(heading(page, 'Sign in')).toBeVisible();
  await openPeople(page);
  const row = request(page, email);
  await row.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByRole('dialog')).toContainText(email);
  await button(page, 'Confirm decline').click();
  await expect(row).toHaveCount(0);
});

test('expired setup and reset links give different next steps', async ({ page }) => {
  await page.goto('/start/expired');
  await expect(page.getByRole('alert')).toContainText('setup log');
  await expect(page.getByRole('alert')).not.toContainText('reset link');
  await page.goto('/reset-password/expired');
  await expect(page.getByRole('alert')).toContainText('new reset link');
  await expect(page.getByRole('alert')).not.toContainText('setup log');
});

test('theme follows the system until a browser preference is saved', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await signIn(page, 'admin');
  await account(page).click();
  const picker = page.getByRole('combobox', { name: 'Theme', exact: true });
  const background = () =>
    page.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor);
  await expect(picker).toHaveValue('system');
  const dark = await background();
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await background();
  expect(light).not.toBe(dark);
  await picker.selectOption('dark');
  await page.reload();
  await expect(picker).toHaveValue('dark');
  expect(await background()).toBe(dark);
  await picker.selectOption('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).toBe(light);
  await picker.selectOption('system');
  expect(await background()).toBe(dark);
});
