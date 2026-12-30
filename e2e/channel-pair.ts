import { type Page } from '@playwright/test';
import { scriptAdapter } from './adapter-fixtures.js';
import { answer, named, withVersionId } from './answers.js';
import { harnessBuilds, modelEntries } from './catalogue.js';
import { signIn } from './sign-in.js';

/** Saved pins for the channel journeys. Use real versions even before the sample library is populated. */
export async function channels(page: Page, name: string) {
  await signIn(page, 'engineer');
  await page.waitForURL(/\/projects\/[^/]+\//);
  const root = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
  const build = named(await harnessBuilds(page), scriptAdapter.name);
  const save = async (kind: string, data: object) => {
    const response = await page.request.post('/api' + root + '/' + kind + '-configs', {
      data: { ...data, reason: 'Test channel access' },
    });
    return (await answer(response, withVersionId)).versionId;
  };
  const model = async (modelName: string, title: string) => {
    const { currentVersion } = named(await modelEntries(page), modelName);
    return save('model', { name: title, modelEntryVersionId: currentVersion.id });
  };
  const harness = async (title: string, stepBudget: number) =>
    save('harness', { name: title, harnessBuildId: build.id, settings: { stepBudget } });
  const pair = {
    modelConfigVersionId: await model('gpt-6-luna', name),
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
