import { expect, test } from '@playwright/test';
import { login } from './helpers';

// UX-5: the stepper options sit in Settings > Screens > Interface. EN and AR. Read only here: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`stepper options (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-stepper-enabled')).toBeVisible();
    await expect(page.getByTestId('ui-stepper-draft')).toBeVisible();
    await page.getByTestId('ui-stepper').screenshot({ path: `test-results/stepper-${c.locale}.png` });
  });
}
