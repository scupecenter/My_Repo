import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P13 (migration 1072): the empty state card sits in Settings > Screens > Dashboard, both options off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard empty state defaults`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/dashboard');
    await expect(page.getByTestId('page-des')).toBeVisible();
    await expect(page.getByTestId('des-na-label')).not.toBeChecked();
    await expect(page.getByTestId('des-empty-actions')).not.toBeChecked();
  });
}
