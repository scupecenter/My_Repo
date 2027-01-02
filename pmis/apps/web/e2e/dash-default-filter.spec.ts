import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P9 (migration 1073): the default filter card sits in Settings > Screens > Dashboard, enabled off and the label on by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard default filter defaults`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/dashboard');
    await expect(page.getByTestId('page-ddf')).toBeVisible();
    await expect(page.getByTestId('ddf-enabled')).not.toBeChecked();
    await expect(page.getByTestId('ddf-banner')).toBeChecked();
  });
}
