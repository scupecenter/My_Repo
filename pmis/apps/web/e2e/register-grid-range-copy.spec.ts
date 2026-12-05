import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Grid Excel features, XL-4 batch c1 (spec docs/plans/specs/grid-excel-features.md, S5): the range selection and copy
// of a register grid (Layout panel > Display "Spreadsheet editing", the 0832 org switch reused, default on). Click
// anchors the selection, shift-click extends it; Ctrl+C or the footer Copy puts the rectangle on the clipboard as
// tab/line text, the values as displayed. The mousedown events are dispatched (not clicked) so the record drawer of a
// plain click does not open over the list. EN/light and AR/dark.
const PM = '00000000-0000-4000-8000-000000001001';
const PREFS_KEY = `pmis.table.register-procurement.${PM}`;
const CASES = [
  { locale: 'en', theme: 'light', cells: '4 cells' },
  { locale: 'ar', theme: 'dark', cells: '4 خلايا' },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.use({ viewport: { width: 1440, height: 1400 } });
    test.beforeEach(async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.addInitScript(([l, t, k]) => {
        localStorage.setItem('pmis.locale', l);
        localStorage.setItem('pmis.theme', t);
        // once only: the script runs again on each navigation and must not wipe the app's own saved prefs
        if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ order: [], hidden: [], width: {} }));
      }, [c.locale, c.theme, PREFS_KEY]);
      await login(page, 'pm');
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.locator('div[role="listitem"][data-testid^="reg-row-"]').first()).toBeVisible();
    });

    test('a selected range copies as spreadsheet text and Escape clears it', async ({ page }) => {
      const rows = page.locator('div[role="listitem"][data-testid^="reg-row-"]');
      const a = rows.nth(0).locator('[data-col="f:pr_no"]');
      const b = rows.nth(1).locator('[data-col="f:pr_date"]');
      // anchor, then shift-extend over a 2x2 rectangle
      await a.dispatchEvent('mousedown', { button: 0 });
      await b.dispatchEvent('mousedown', { button: 0, shiftKey: true });
      await expect(page.locator('[data-selected="true"]')).toHaveCount(4);
      const foot = page.getByTestId('reg-range-foot');
      await expect(foot).toBeVisible();
      await expect(page.getByTestId('reg-range-count')).toHaveText(c.cells);
      // Ctrl+C with the focus inside the grid: the clipboard holds the rectangle as tab/line text
      await rows.first().focus();
      await page.keyboard.press('Control+C');
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      const ta = (await rows.nth(0).locator('[data-col="f:pr_no"]').innerText()).trim();
      const tb = (await rows.nth(0).locator('[data-col="f:pr_date"]').innerText()).trim();
      const tc = (await rows.nth(1).locator('[data-col="f:pr_no"]').innerText()).trim();
      const td = (await rows.nth(1).locator('[data-col="f:pr_date"]').innerText()).trim();
      expect(copied).toBe(`${ta}\t${tb}\n${tc}\t${td}`);
      // the footer Copy writes the same text
      await page.getByTestId('reg-range-copy').click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(copied);
      // Escape clears the selection and the footer
      await rows.first().focus();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
      await expect(foot).toBeHidden();
    });

    test('the Display option switches the range editing of the grid', async ({ page }) => {
      await page.getByTestId('register-view').click();
      const box = page.getByTestId('display-rangeedit');
      await expect(box).toBeVisible();
      await box.uncheck({ force: true });
      await page.keyboard.press('Escape');
      const rows = page.locator('div[role="listitem"][data-testid^="reg-row-"]');
      const a = rows.nth(0).locator('[data-col="f:pr_no"]');
      await a.dispatchEvent('mousedown', { button: 0 });
      await rows.nth(1).locator('[data-col="f:pr_no"]').dispatchEvent('mousedown', { button: 0, shiftKey: true });
      await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
      await expect(page.getByTestId('reg-range-foot')).toBeHidden();
    });
  });
}
