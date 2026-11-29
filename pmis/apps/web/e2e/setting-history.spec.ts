import { expect, test } from '@playwright/test';
import { login } from './helpers';

// SL-4: the History button of a Settings section lists the rows; the Security tab offers no restore; Settings > Screens > History opens. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`setting history: panel, security view only, settings page (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/data/training');
    await page.getByTestId('sh-open').click();
    await expect(page.getByTestId('sh-panel')).toBeVisible();
    await page.screenshot({ path: `test-results/setting-history-${c.locale}.png` });
    await page.goto('/admin/settings/security/locks');
    await page.getByTestId('sh-open').click();
    await expect(page.getByTestId('sh-panel')).toBeVisible();
    await expect(page.locator('[data-testid^="sh-restore-"]')).toHaveCount(0);
    await page.goto('/admin/settings/screens/history');
    await expect(page.getByTestId('page-sh-settings')).toBeVisible();
  });
}
