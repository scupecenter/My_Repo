import type { Locator, Page } from '@playwright/test';

/** Picks from a ui Select (Radix) the way selectOption picked from the
 *  native element it replaced: by value, by label, or by option index. */
export async function pickSelect(
  page: Page,
  target: Locator,
  pick: string | { label: string } | { index: number },
): Promise<void> {
  // The trigger may sit below the fold of a scrolling panel (the Layout
  // panel); selectOption never needed a visible click point, a click does.
  await target.scrollIntoViewIfNeeded();
  await target.click();
  if (typeof pick === 'string') {
    const option = page.locator(`[role="option"][data-value="${pick.replace(/"/g, '\\"')}"]`);
    await option.scrollIntoViewIfNeeded();
    await option.click();
  } else if ('label' in pick) {
    await page.getByRole('option', { name: pick.label, exact: true }).click();
  } else {
    await page.getByRole('option').nth(pick.index).click();
  }
}
