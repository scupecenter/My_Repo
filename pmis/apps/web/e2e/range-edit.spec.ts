import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-054: range copy, paste and fill-down on the Site Master grid is a Display option; the organization default is in Settings > Screens > Tables and the
// person's own choice is in the Layout panel of the grid. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`range editing option: Settings default and the grid Layout panel (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/settings/screens/tables');
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');
    await expect(page.getByTestId('display-default-rangeedit')).toBeChecked();
    await page.screenshot({ path: `test-results/range-edit-settings-${c.locale}.png` });

    await page.goto('/sites');
    const grid = page.getByTestId('site-master-grid');
    if (await grid.count()) {
      await page.getByTestId('sites-view').click();
      await expect(page.getByTestId('display-rangeedit')).toBeChecked();
      await page.getByTestId('display-rangeedit').uncheck();
      await expect(page.getByTestId('site-master-grid-scroll')).not.toHaveAttribute('data-range-edit', 'true');
      await page.getByTestId('display-rangeedit').check();
      await expect(page.getByTestId('site-master-grid-scroll')).toHaveAttribute('data-range-edit', 'true');
      await page.keyboard.press('Escape');
    }
  });
}
