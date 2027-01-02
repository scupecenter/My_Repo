import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P15 (migration 1076): the print and export card sits in Settings > Screens > Dashboard, both options off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard print and export defaults`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/dashboard');
    await expect(page.getByTestId('page-dpr')).toBeVisible();
    await expect(page.getByTestId('dpr-filter-header')).not.toBeChecked();
    await expect(page.getByTestId('dpr-card-csv')).not.toBeChecked();
  });
}
