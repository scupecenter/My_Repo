import type { Locator, Page } from '@playwright/test';

/** Picks from a ui Select (Radix) the way selectOption picked from the
 *  native element it replaced: by value, by label, or by option index. */
export async function pickSelect(
  page: Page,
  target: Locator,
  pick: string | { label: string } | { index: number },
): Promise<void> {
  await target.click();
  if (typeof pick === 'string') {
    await page.locator(`[role="option"][data-value="${pick.replace(/"/g, '\\"')}"]`).click();
  } else if ('label' in pick) {
    await page.getByRole('option', { name: pick.label, exact: true }).click();
  } else {
    await page.getByRole('option').nth(pick.index).click();
  }
}
