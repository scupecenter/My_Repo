import { expect, test } from '@playwright/test';
import { login } from './helpers';

// V-2: the tree layout of Sites and its options in Settings > Screens > Interface. EN and AR. Read only: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`tree grid (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/sites?layout=tree');
    await expect(page.getByTestId('sites-tree')).toBeVisible();
    await expect(page.getByTestId('sites-tree-grid').getByRole('row').first()).toBeVisible();
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-tree-grid-expand')).toBeVisible();
    await page.getByTestId('ui-tree-grid').screenshot({ path: `test-results/tree-grid-${c.locale}.png` });
  });
}
