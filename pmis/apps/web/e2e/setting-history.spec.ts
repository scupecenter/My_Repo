import { expect, test } from '@playwright/test';
import { login } from './helpers';

// SL-4: the History button of a Settings section lists the rows; the Security tab restore is for a System Admin (same save); Settings > Screens > History opens. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`setting history: panel, security restore, settings page (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/data/training');
    await page.getByTestId('sh-open').click();
    await expect(page.getByTestId('sh-panel')).toBeVisible();
    await page.screenshot({ path: `test-results/setting-history-${c.locale}.png` });
    await page.goto('/admin/settings/security/locks');
    await page.getByTestId('sh-open').click();
    await expect(page.getByTestId('sh-panel')).toBeVisible();
    // 9bb8f0538e: a System Admin can restore on the Security tab too (the same save, step-up, reason and audit as the tab's own screen)
    await expect(page.locator('[data-testid^="sh-restore-"]')).toHaveCount(1);
    await page.goto('/admin/settings/screens/history');
    await expect(page.getByTestId('page-sh-settings')).toBeVisible();
  });
}
