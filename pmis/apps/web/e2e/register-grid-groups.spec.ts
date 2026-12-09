import { expect, test } from '@playwright/test';
import { login } from './helpers';

// XL-7 (0.15.1411 and 0.15.9525; spec docs/plans/specs/register-row-grouping.md): row grouping on the register grid. Off by default (Settings > Screens >
// Tables); once on, the Layout panel offers Group by / Then by, the list shows a header per group with its count (server side) and folds a group.
// EN/light and AR/dark.
const CASES = [
  { locale: 'en', theme: 'light' },
  { locale: 'ar', theme: 'dark' },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t]) => {
        localStorage.setItem('pmis.locale', l);
        localStorage.setItem('pmis.theme', t);
      }, [c.locale, c.theme]);
      await login(page, 'pm');
    });

    test('off by default, switched on in Settings, groups the rows by state and folds a group', async ({ page }) => {
      await page.getByTestId('nav-procurement').click();
      await expect(page.locator('[data-testid^="reg-row-"]').first()).toBeVisible();
      await page.getByTestId('register-view').click();
      await expect(page.getByTestId('register-view-panel')).toBeVisible();
      await expect(page.getByTestId('register-group-0')).toHaveCount(0);
      await page.keyboard.press('Escape');

      await page.goto('/admin/settings/screens/tables');
      await page.getByTestId('gg-enabled').check();
      await page.getByTestId('gg-save').click();
      await page.getByTestId('gg-dialog-reason').fill('pilot row grouping');
      await page.getByTestId('gg-dialog-submit').click();
      await expect(page.getByTestId('gg-save')).toBeDisabled();

      await page.goto('/registers/procurement?grp=state');
      await expect(page.getByTestId('reg-group-head').first()).toBeVisible();
      const rows = await page.locator('[data-testid^="reg-row-"]').count();
      expect(rows).toBeGreaterThan(1);
      // the header counts add up to the filtered rows (server side)
      const counts = await page.getByTestId('reg-group-count').allInnerTexts();
      expect(counts.reduce((n, x) => n + Number(x.replace(/[^\d]/g, '') || 0), 0)).toBe(rows);
      // fold the first group: its rows leave, the header stays; expand all brings them back
      await page.getByTestId('reg-group-toggle-0').first().click();
      expect(await page.locator('[data-testid^="reg-row-"]').count()).toBeLessThan(rows);
      await expect(page.getByTestId('reg-group-head').first()).toBeVisible();
      await page.getByTestId('register-view').click();
      await page.getByTestId('register-group-expand').click();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-testid^="reg-row-"]')).toHaveCount(rows);
    });
  });
}
