import { expect, test } from '@playwright/test';
import { login } from './helpers';

// LI-8: the view modes as icon buttons beside the Layout button. EN and AR. Read only.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`layout switcher icons (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/my-work');
    await expect(page.getByTestId('my-work-view-seg')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('my-work-view-seg').screenshot({ path: `test-results/layout-switch-${c.locale}.png` });
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-layout-switch')).toBeVisible();
  });
}
