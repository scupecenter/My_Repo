import { expect, test } from '@playwright/test';
import { login } from './helpers';

// UX-5: the phone layout options sit in Settings > Screens > Interface. EN and AR. Read only here: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`phone layout options (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-ff-tab_bar')).toBeVisible();
    await expect(page.getByTestId('ui-ff-pull_refresh')).toBeVisible();
    await expect(page.getByTestId('ui-ff-one_hand')).toBeVisible();
    await page.getByTestId('ui-field-first').screenshot({ path: `test-results/field-first-${c.locale}.png` });
  });
}
