import { expect, test } from '@playwright/test';
import { login } from './helpers';

// XL-6 e2 (the calculated-columns spec, docs/plans/specs/register-calculated-columns.md): a computed column on a register
// grid sorts (0.15.1373), checklists (0.15.1374) and totals (0.15.1376) like the number it stores. The mock procurement
// register carries pr_to_po (7 on PR-2026-015, 3 on PR-2026-061, blank elsewhere); the table prefs show every column
// (the grid has no show-hidden control of its own, like the totals spec). EN/light and AR/dark.
const PM = '00000000-0000-4000-8000-000000001001';
const PREFS_KEY = `pmis.table.register-procurement.${PM}`;
const CASES = [
  { locale: 'en', theme: 'light', asc: 'Sort ascending', blanks: '(Blanks)', totals: 'Totals' },
  { locale: 'ar', theme: 'dark', asc: 'ترتيب تصاعدي', blanks: '(فارغ)', totals: 'الإجماليات' },
] as const;

const cells = async (page: import('@playwright/test').Page) =>
  (await page.locator('[data-testid="register-list"] [data-col="f:pr_to_po"]').allInnerTexts()).map((x) => x.trim());

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t, k]) => {
        localStorage.setItem('pmis.locale', l);
        localStorage.setItem('pmis.theme', t);
        if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ order: [], hidden: [], width: {} }));
      }, [c.locale, c.theme, PREFS_KEY]);
      await login(page, 'pm');
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.locator('[data-testid^="reg-row-"]').first()).toBeVisible();
    });

    test('the header menu of a computed column sorts and checklists it like a number', async ({ page }) => {
      // sort ascending: 3, 7, then the blanks last
      await page.getByTestId('col-menu-f:pr_to_po').click();
      const panel = page.getByTestId('col-menu-panel-f:pr_to_po');
      await expect(panel).toContainText(c.asc);
      await page.getByTestId('sort-asc-f:pr_to_po').click();
      await expect(page).toHaveURL(/sort=pr_to_po\.asc/);
      const got = await cells(page);
      expect(got.slice(0, 2)).toEqual(['3', '7']);
      expect(got.slice(2).every((x) => x === '—')).toBe(true);
      // the checklist lists the values with the blanks row
      await page.getByTestId('col-menu-f:pr_to_po').click();
      await expect(page.getByTestId('checklist-search-f:pr_to_po')).toBeVisible();
      const again = page.getByTestId('col-menu-panel-f:pr_to_po');
      await expect(again).toContainText('3');
      await expect(again).toContainText('7');
      await expect(again).toContainText(c.blanks);
      await page.keyboard.press('Escape');
      // the totals row totals the column (opt-in)
      await page.getByTestId('register-view').click();
      await page.getByTestId('display-totals').check();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('reg-totals-row')).toBeVisible();
      await expect(page.getByTestId('reg-totals-pr_to_po')).toHaveText('10');
      await page.getByTestId('register-view').click();
      await page.getByTestId('display-totals').uncheck();
      await page.keyboard.press('Escape');
    });
  });
}
