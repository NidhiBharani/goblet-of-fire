import { expect, type Page } from '@playwright/test';
import { scriptAdapter } from './adapter-fixtures.js';
import { signIn } from './sign-in.js';

function id(input: unknown, key = 'id') {
  if (input && typeof input === 'object') {
    const value: unknown = Object.entries(input).find(([name]) => name === key)?.[1];
    if (typeof value === 'string') return value;
  }
  throw new Error('Missing ' + key);
}
async function find(page: Page, path: string, name: string) {
  const entries: unknown = await (await page.request.get('/api/' + path)).json();
  if (!Array.isArray(entries)) throw new Error('Missing ' + path);
  const rows: unknown[] = entries;
  return rows.find(
    (entry) => entry && typeof entry === 'object' && 'name' in entry && entry.name === name,
  );
}

/** Saved pins for the channel journeys. Use real versions even before the sample library is populated. */
export async function channels(page: Page, name: string) {
  await signIn(page, 'engineer');
  await page.waitForURL(/\/projects\/[^/]+\//);
  const root = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
  const build = await find(page, 'harness-builds', scriptAdapter.name);
  const save = async (kind: string, data: object) => {
    const response = await page.request.post('/api' + root + '/' + kind + '-configs', {
      data: { ...data, reason: 'Test channel access' },
    });
    expect(response.ok()).toBe(true);
    return id(await response.json(), 'versionId');
  };
  const model = async (modelName: string, title: string) => {
    const entry = await find(page, 'model-entries', modelName);
    if (!entry || typeof entry !== 'object' || !('currentVersion' in entry))
      throw new Error('Missing ' + modelName);
    return save('model', { name: title, modelEntryVersionId: id(entry.currentVersion) });
  };
  const harness = async (title: string, stepBudget: number) =>
    save('harness', { name: title, harnessBuildId: id(build), settings: { stepBudget } });
  const pair = {
    modelConfigVersionId: await model('deepseek-v4-pro', name),
    harnessConfigVersionId: await harness(name, 30),
  };
  return {
    root,
    pair,
    model,
    harness,
    playground: root + '/playground?' + new URLSearchParams(pair).toString(),
  };
}
