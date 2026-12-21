import { expect, test } from '@playwright/test';
import { login } from './helpers';

for (const locale of ['en', 'ar'] as const) {
  test(`warehouse supplier returns: the status filter reads the Settings list (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/warehouse?tab=rma');
    await expect(page.getByTestId('wh-rma')).toBeVisible();
    const filter = page.getByTestId('wh-rma-filter');
    await expect(filter.locator('option')).toHaveCount(6);
    await expect(filter.locator('option', { hasText: locale === 'ar' ? 'استُبدل' : 'Replaced' })).toHaveCount(1);
    await expect(filter.locator('option', { hasText: locale === 'ar' ? 'مغلق' : 'Closed' })).toHaveCount(1);
    await page.getByTestId('wh-rma').screenshot({ path: `test-results/wh-rma-${locale}.png` });
  });
}
