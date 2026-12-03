import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Grid Excel features, batch 1 (0.15.3014; spec docs/plans/specs/grid-excel-features.md): the column header menu of a
// register grid sorts the list on the server (up to 4 keys, the fixed order breaks ties), the keys live in the URL.
// EN/light and AR/dark.
const CASES = [
  { locale: 'en', theme: 'light', asc: 'Sort ascending', desc: 'Sort descending', thenDesc: 'Then descending', clear: 'Clear sort' },
  { locale: 'ar', theme: 'dark', asc: 'ترتيب تصاعدي', desc: 'ترتيب تنازلي', thenDesc: 'ثم تنازلي', clear: 'مسح الترتيب' },
] as const;

const prNos = async (page: import('@playwright/test').Page) =>
  (await page.locator('[data-testid="register-list"] [data-col="f:pr_no"]').allInnerTexts()).map((x) => x.trim());
/** Ascending with blanks last (the spec: a blank sorts last whatever the direction). */
const expectOrder = (got: string[], dir: 'asc' | 'desc') => {
  const filled = got.filter((x) => x !== '—');
  expect(got.slice(filled.length)).toEqual(got.filter((x) => x === '—'));
  expect([...filled].sort((a, b) => (dir === 'asc' ? a : b).localeCompare(dir === 'asc' ? b : a, undefined, { numeric: true }))).toEqual(filled);
};

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
      await login(page, 'pm');
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.locator('[data-testid^="reg-row-"]').first()).toBeVisible();
    });

    test('the header menu sorts the grid on the server and the URL keeps the keys', async ({ page }) => {
      // ascending
      await page.getByTestId('col-menu-f:pr_no').click();
      await expect(page.getByTestId('col-menu-panel-f:pr_no')).toContainText(c.asc);
      await page.getByTestId('sort-asc-f:pr_no').click();
      await expect(page).toHaveURL(/sort=pr_no\.asc/);
      const asc = await prNos(page);
      expect(asc.length).toBeGreaterThan(1);
      expectOrder(asc, 'asc');
      // descending
      await page.getByTestId('col-menu-f:pr_no').click();
      await page.getByTestId('sort-desc-f:pr_no').click();
      await expect(page).toHaveURL(/sort=pr_no\.desc/);
      const desc = await prNos(page);
      expectOrder(desc, 'desc');
      // then by: the state column joins the sort
      await page.getByTestId('col-menu-state').click();
      await expect(page.getByTestId('col-menu-panel-state')).toContainText(c.thenDesc);
      await page.getByTestId('sort-then-desc-state').click();
      await expect(page).toHaveURL(/sort=pr_no\.desc(?:%2C|,)state\.desc/);
      // clear
      await page.getByTestId('col-menu-f:pr_no').click();
      await expect(page.getByTestId('col-menu-panel-f:pr_no')).toContainText(c.clear);
      await page.getByTestId('sort-clear-f:pr_no').click();
      await expect(page).not.toHaveURL(/sort=/);
      // a reload with a sort in the URL applies it
      await page.goto(`/registers/procurement?sort=pr_no.asc`);
      await expect(page.locator('[data-testid^="reg-row-"]').first()).toBeVisible();
      const again = await prNos(page);
      expectOrder(again, 'asc');
    });
  });
}
