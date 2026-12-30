import { expect, type Page } from '@playwright/test';

/** Check the rendered screen, including the cards and controls inside the shared shell. */
export async function expectExperimentScreen(page: Page, title: string, state?: string) {
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText(title);
  if (state) await expect(main.locator('.page-title')).toContainText(state);
  const decorations = await main.locator('*').evaluateAll((elements) =>
    elements.flatMap((element) => {
      const style = window.getComputedStyle(element);
      return style.backgroundImage.includes('gradient(') ||
        style.boxShadow !== 'none' ||
        style.textShadow !== 'none'
        ? [element.tagName + '.' + element.classList.value]
        : [];
    }),
  );
  expect(decorations).toEqual([]);
}

/** Makes a draft on the Experiments page, from a saved setup when one is named. */
export async function createDraft(page: Page, name: string, setup?: string) {
  await page.getByRole('button', { name: 'New experiment', exact: true }).click();
  const dialog = page.getByRole('dialog');
  if (setup) await dialog.getByLabel('Saved setup').selectOption({ label: setup });
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: 'Create draft', exact: true }).click();
}
