import { expect, test } from '@playwright/test';
import { login } from './helpers';

// FINAL-U4b (migration 1058): every tab strip is a TabList; the Settings tab strip answers the arrow keys once the setting is on. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: library and settings strips are tab lists`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'admin');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('page-tabsx')).toBeVisible();
    await expect(page.getByRole('tablist').first()).toBeVisible();
    await expect(page.getByTestId('settings-tab-all')).toHaveAttribute('role', 'tab');
    await expect(page.getByTestId('tabsx-arrow-keys')).not.toBeChecked();
  });
}
