import { expect, test } from '@playwright/test';
import { login } from './helpers';

// LI-3 (migration 1059): the status menu card sits in Settings > Screens > Interface, off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: status menu setting is off by default`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'admin');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('page-stmenu')).toBeVisible();
    await expect(page.getByTestId('stmenu-enabled')).not.toBeChecked();
  });
}
