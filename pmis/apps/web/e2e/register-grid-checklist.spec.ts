import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Grid Excel features, batch 2 (0.15.3015; spec docs/plans/specs/grid-excel-features.md): the header menu of a register
// grid column carries a value checklist (the distinct values of the column inside the current filters, top 50 by count,
// the blanks as a row). Apply writes the selection into the filter tree in the URL; Clear removes it. EN/light and AR/dark.
const CASES = [
  { locale: 'en', theme: 'light', heading: 'Filter by value', search: 'Search values', blanks: '(Blanks)', apply: 'Apply', clear: 'Clear' },
  { locale: 'ar', theme: 'dark', heading: 'تصفية حسب القيمة', search: 'ابحث في القيم', blanks: '(فارغ)', apply: 'تطبيق', clear: 'مسح' },
] as const;

const prNos = async (page: import('@playwright/test').Page) =>
  (await page.locator('[data-testid="register-list"] [data-col="f:pr_no"]').allInnerTexts()).map((x) => x.trim());

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
      await login(page, 'pm');
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.locator('[data-testid^="reg-row-"]').first()).toBeVisible();
    });

    test('the checklist filters the grid through the filter tree', async ({ page }) => {
      await page.getByTestId('col-menu-f:pr_no').click();
      const panel = page.getByTestId('col-menu-panel-f:pr_no');
      await expect(panel).toContainText(c.heading);
      await expect(page.getByTestId('checklist-search-f:pr_no')).toBeVisible();
      // the values come from the server with their counts, the blanks row last
      await expect(panel).toContainText('PR-2026-014');
      await expect(panel).toContainText(c.blanks);
      const all = await prNos(page);
      expect(all.length).toBeGreaterThan(3);
      // the search box narrows the fetched list
      await page.getByTestId('checklist-search-f:pr_no').fill('HPR');
      await expect(panel).toContainText('HPR-2026-044');
      await expect(panel).not.toContainText('PR-2026-061');
      await page.getByTestId('checklist-search-f:pr_no').fill('');
      // uncheck every value but one, then apply: the tree in the URL holds the in-condition
      const boxes = panel.locator('input[type="checkbox"]');
      const n = await boxes.count();
      for (let i = 0; i < n; i += 1) {
        const b = boxes.nth(i);
        if (await b.isChecked()) await b.click();
      }
      await panel.getByText('PR-2026-061', { exact: true }).click();
      await page.getByTestId('checklist-apply-f:pr_no').click();
      await expect(page).toHaveURL(/adv=/);
      await expect(page).toHaveURL(/pr_no/);
      const one = await prNos(page);
      expect(one).toEqual(['PR-2026-061']);
      // clear removes the condition
      await page.getByTestId('col-menu-f:pr_no').click();
      await expect(panel.getByText(c.clear)).toBeVisible();
      await page.getByTestId('checklist-clear-f:pr_no').click();
      await expect(page).not.toHaveURL(/adv=/);
      expect((await prNos(page)).length).toBe(all.length);
    });
  });
}
