import { expect, test } from '@playwright/test';
import { login } from './helpers';

// LI-7 (migration 1068): the row quick actions card sits in Settings > Screens > Interface, both options off by default. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: row quick settings are off by default`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'admin');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('page-rqk')).toBeVisible();
    await expect(page.getByTestId('rqk-hover-actions')).not.toBeChecked();
    await expect(page.getByTestId('rqk-add-key')).not.toBeChecked();
  });
}
