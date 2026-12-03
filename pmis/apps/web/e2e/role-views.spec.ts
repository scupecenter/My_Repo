import { expect, test } from '@playwright/test';
import { login } from './helpers';

// V-6: the default view by role sits in Settings > Screens > Interface. EN and AR. Read only here: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`default view by role (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-role-views')).toBeVisible();
    await expect(page.getByTestId('ui-roleviews-add')).toBeVisible();
    await page.getByTestId('ui-role-views').screenshot({ path: `test-results/role-views-${c.locale}.png` });
  });
}
