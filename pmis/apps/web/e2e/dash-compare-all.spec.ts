import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P10 (migration 1074): the Compare with card sits in Settings > Screens > Dashboard, both options off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard Compare with defaults`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/dashboard');
    await expect(page.getByTestId('page-dca')).toBeVisible();
    await expect(page.getByTestId('dca-all-cards')).not.toBeChecked();
    await expect(page.getByTestId('dca-remember')).not.toBeChecked();
  });
}
