import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P14 (migration 1075): the keyboard and motion card sits in Settings > Screens > Dashboard, both options off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard keyboard and motion defaults`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/dashboard');
    await expect(page.getByTestId('page-dkb')).toBeVisible();
    await expect(page.getByTestId('dkb-card-keys')).not.toBeChecked();
    await expect(page.getByTestId('dkb-still')).not.toBeChecked();
  });
}
