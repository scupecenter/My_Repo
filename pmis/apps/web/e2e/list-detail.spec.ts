import { expect, test } from '@playwright/test';
import { login } from './helpers';

// V-3: the list and detail layout of Sites, and its options in Settings > Screens > Interface. EN and AR. Read only: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`list and detail (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/sites?layout=split');
    await expect(page.getByTestId('sites-ld')).toBeVisible();
    await page.getByTestId('sites-ld-list').getByRole('option').first().click();
    await expect(page.getByTestId('sites-ld-pane')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sites-ld-pane')).toHaveCount(0);
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-list-detail-width')).toBeVisible();
    await page.getByTestId('ui-list-detail').screenshot({ path: `test-results/list-detail-${c.locale}.png` });
  });
}
