import { expect, test } from '@playwright/test';
import { login } from './helpers';

// MO-5 (migration 1069): the list motion card sits in Settings > Screens > Interface, both options off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: list motion settings are off by default`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'admin');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('page-lmo')).toBeVisible();
    await expect(page.getByTestId('lmo-rows')).not.toBeChecked();
    await expect(page.getByTestId('lmo-counters')).not.toBeChecked();
  });
}
