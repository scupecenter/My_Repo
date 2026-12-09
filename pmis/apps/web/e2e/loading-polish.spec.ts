import { expect, test } from '@playwright/test';
import { login } from './helpers';

// UX-14: the loading polish sits in Settings > Screens > Interface. EN and AR. Read only here: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`loading polish in Settings > Screens > Interface (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-loading')).toBeVisible();
    await expect(page.getByTestId('ui-loading-enabled')).toBeVisible();
    await expect(page.getByTestId('ui-loading-level')).toBeVisible();
    await page.getByTestId('ui-loading').screenshot({ path: `test-results/loading-polish-${c.locale}.png` });
  });
}
