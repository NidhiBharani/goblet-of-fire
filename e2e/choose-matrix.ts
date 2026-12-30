import { expect, type Page } from '@playwright/test';
import { named } from './answers.js';
import { harnessBuilds, modelEntries } from './catalogue.js';

/** Select exactly these version labels, in this order, in a saved draft. */
export async function openMatrix(page: Page, models: string[], harnesses: string[]) {
  await page.getByRole('button', { name: 'Choose combinations' }).click();
  const dialog = page.getByRole('dialog', { name: 'Comparison matrix' });
  for (const [name, labels] of [
    ['Model configs', models],
    ['Harness configs', harnesses],
  ] as const) {
    const group = dialog.getByRole('group', { name, exact: true });
    await expect(group.getByRole('checkbox').first()).toBeVisible();
    const checked = group.getByRole('checkbox', { checked: true });
    while (await checked.count()) await checked.first().uncheck();
    for (const label of labels)
      await group.getByRole('checkbox', { name: label, exact: true }).check();
  }
  return dialog;
}

export async function chooseMatrix(page: Page, models: string[], harnesses: string[]) {
  const dialog = await openMatrix(page, models, harnesses);
  await dialog.getByRole('button', { name: 'Preview matrix' }).click();
  await dialog.getByRole('button', { name: 'Apply matrix' }).click();
  await expect(dialog).toBeHidden();
}

/** Independent project choices. No experiment or combined config is created here. */
export async function matrixChoices(page: Page, prefix: string) {
  const project = /\/projects\/[^/]+/.exec(page.url())?.[0];
  if (!project) throw new Error('Open a project first');
  const entries = await modelEntries(page);
  const builds = (await harnessBuilds(page)).filter(({ name }) => name === 'hermes');
  const save = async (kind: string, title: string, body: object) => {
    const name = prefix + ' ' + title;
    const answer = await page.request.post('/api' + project + '/' + kind + '-configs', {
      data: { ...body, name, reason: 'Compare settings' },
    });
    expect(answer.ok(), await answer.text()).toBe(true);
    return name + ' v1';
  };
  const model = (title: string, name: string) =>
    save('model', title, { modelEntryVersionId: named(entries, name).currentVersion.id });
  const harness = async (title: string, stepBudget: number, index: number) => {
    const build = builds.at(index);
    if (!build) throw new Error('Missing harness');
    return save('harness', title, {
      harnessBuildId: build.id,
      settings: { stepBudget, memoryMode: 'on' },
    });
  };
  return {
    model: await model('model', 'gpt-6-luna'),
    other: await model('other', 'mistral-5-nano'),
    harness: await harness('harness', 30, -1),
    fewer: await harness('fewer steps', 20, -1),
    older: await harness('older', 30, 0),
  };
}
