import { expect, type Page } from '@playwright/test';
import { z } from 'zod';
import { answer, named, withId } from './answers.js';

/** Makes a project as an admin and returns the start of its addresses. */
export async function createProject(page: Page, name: string): Promise<string> {
  const response = await page.request.post('/api/projects', { data: { name } });
  return '/projects/' + (await answer(response, withId)).id;
}

/** Gives a job to the canned judge, as an admin, and returns the id of its model entry. */
export async function assignJudge(
  page: Page,
  job: 'judge' | 'ai_reviewer' | 'default_model' = 'judge',
): Promise<string> {
  const judges = await answer(
    await page.request.get('/api/judges'),
    z.array(z.object({ name: z.string(), modelEntryId: z.string() })),
  );
  const { modelEntryId } = named(judges, 'mistral-5-nano');
  const response = await page.request.put('/api/model-assignments/' + job, {
    data: { modelEntryId, reason: 'Use the canned judge' },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return modelEntryId;
}

/** Runs something while the second engineer holds only this role in the project. */
export async function withRole(
  admin: Page,
  project: string,
  role: { name: string; grants: Record<string, 'yes'> },
  run: () => Promise<void>,
): Promise<void> {
  const accounts = await answer(
    await admin.request.get('/api/accounts'),
    z.array(z.object({ id: z.string(), email: z.string() })),
  );
  const account = accounts.find(({ email }) => email === 'second-engineer@test.example');
  if (!account) throw new Error('Missing second engineer');
  const { id } = await answer(await admin.request.post('/api/roles', { data: role }), withId);
  const membership = '/api' + project + '/people/' + account.id;
  const assign = async (held: string) => {
    const response = await admin.request.put(membership, { data: { roles: [held] } });
    expect(response.ok(), await response.text()).toBe(true);
  };
  try {
    await assign(id);
    await run();
  } finally {
    await assign('engineer');
    expect((await admin.request.delete('/api/roles/' + id)).ok()).toBe(true);
  }
}
