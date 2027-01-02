import { expect, test } from '@playwright/test';
import { login } from './helpers';

// UX-2 part 2: the bulk bar of My Work. Tick a row, the bar shows with the count and the status, planned-date and assignee tools; Clear empties the
// selection. EN and AR. Nothing is applied (no server change).
const CASES = [
  { locale: 'en', selected: '1 selected' },
  { locale: 'ar', selected: 'تم تحديد 1' },
] as const;

for (const c of CASES) {
  test(`my work bulk bar (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/my-work');
    await expect(page.getByTestId('page-my-work')).toBeVisible({ timeout: 20000 });
    const box = page.locator('[data-testid^="mywork-check-"]').first();
    await expect(box).toBeVisible();
    await box.check();
    const bar = page.getByTestId('mywork-bulk-bar');
    await expect(bar).toBeVisible();
    await expect(page.getByTestId('mywork-bulk-count')).toContainText(c.selected);
    await expect(page.getByTestId('mywork-bulk-op')).toBeVisible();
    await expect(page.getByTestId('mywork-bulk-date')).toBeVisible();
    await expect(page.getByTestId('mywork-bulk-assignee')).toBeVisible();
    await bar.screenshot({ path: `test-results/my-work-bulk-${c.locale}.png` });
    await page.getByTestId('mywork-bulk-clear').click();
    await expect(bar).toHaveCount(0);
  });
}
