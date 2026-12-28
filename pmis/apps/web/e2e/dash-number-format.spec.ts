import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P12 (migration 1071): the number format card sits in Settings > Screens > Dashboard, thousands separator on and Arabic digits off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard number format defaults`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/dashboard');
    await expect(page.getByTestId('page-dnf')).toBeVisible();
    await expect(page.getByTestId('dnf-grouping')).toBeChecked();
    await expect(page.getByTestId('dnf-arabic-digits')).not.toBeChecked();
  });
}
