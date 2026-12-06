import { expect, test } from '@playwright/test';
import { login } from './helpers';

// V-4: the site timeline options sit in Settings > Screens > Interface. EN and AR. Read only here: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`gantt options in Settings > Screens > Interface (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-gantt')).toBeVisible();
    await expect(page.getByTestId('ui-gantt-deps')).toBeVisible();
    await expect(page.getByTestId('ui-gantt-ghost')).toBeVisible();
    await expect(page.getByTestId('ui-gantt-critical')).toBeVisible();
    await page.getByTestId('ui-gantt').screenshot({ path: `test-results/gantt-options-${c.locale}.png` });
  });
}
