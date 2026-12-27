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
