import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Grid Excel features, batch 3 (0.15.1638; spec docs/plans/specs/grid-excel-features.md): the opt-in totals row of a
// register grid (Layout panel > Display, per device, off by default). The visible number columns are totaled on the
// server over the permitted + filtered rows; the first cell carries the filtered row count. EN/light and AR/dark.
// The seed below shows every column: the only mock register field with numbers (receipt_pct: 80, 45, 10 over three of
// the six procurement records) starts hidden, and the register grid has no show-hidden control of its own.
const PM = '00000000-0000-4000-8000-000000001001';
const PREFS_KEY = `pmis.table.register-procurement.${PM}`;
const CASES = [
  { locale: 'en', theme: 'light', label: 'Totals' },
  { locale: 'ar', theme: 'dark', label: 'الإجماليات' },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t, k]) => {
        localStorage.setItem('pmis.locale', l);
        localStorage.setItem('pmis.theme', t);
        // once only: the script runs again on the later goto and must not wipe the totals choice saved by then
        if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ order: [], hidden: [], width: {} }));
      }, [c.locale, c.theme, PREFS_KEY]);
      await login(page, 'pm');
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.locator('[data-testid^="reg-row-"]').first()).toBeVisible();
    });

    test('the totals row is opt-in and totals the filtered rows on the server', async ({ page }) => {
      // off by default
      await expect(page.getByTestId('reg-totals-row')).toHaveCount(0);
      // turn it on in the Layout panel (Display)
      await page.getByTestId('register-view').click();
      await expect(page.getByTestId('register-view-panel')).toBeVisible();
      await page.getByTestId('display-totals').check();
      await page.keyboard.press('Escape');
      // the footer: the count of the filtered rows, then the sum of each visible number column
      await expect(page.getByTestId('reg-totals-row')).toBeVisible();
      await expect(page.getByTestId('reg-totals-row')).toHaveAccessibleName(c.label);
      await expect(page.getByTestId('reg-totals-count')).toHaveText('6');
      await expect(page.getByTestId('reg-totals-receipt_pct')).toHaveText('135');
      // the totals respect the grid filters
      await page.goto('/registers/procurement?state=entry');
      await expect(page.getByTestId('reg-totals-count')).toHaveText('1');
      await expect(page.getByTestId('reg-totals-receipt_pct')).toHaveText('10');
      // back off: the row leaves
      await page.getByTestId('register-view').click();
      await page.getByTestId('display-totals').uncheck();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('reg-totals-row')).toHaveCount(0);
    });
  });
}
