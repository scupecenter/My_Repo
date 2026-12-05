import { expect, test } from '@playwright/test';
import { login } from './helpers';

// SL-12: description and where-used links under the Settings sections. EN and AR. Read only.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`settings page help (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/sla/rules');
    await expect(page.getByTestId('settings-section-desc')).toBeVisible();
    await expect(page.getByTestId('settings-where-used')).toBeVisible();
    await page.getByTestId('settings-section-help').screenshot({ path: `test-results/settings-help-${c.locale}.png` });
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-settings-help')).toBeVisible();
  });
}
