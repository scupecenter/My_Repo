import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers';

// Grid Excel features, XL-4 batch c3 (spec docs/plans/specs/grid-excel-features.md, S5): fill down on a register grid.
// Ctrl+D or the footer Fill down button copies the displayed text of each column's top cell into the rows below,
// through the same one-cell save path as paste; a cell the user cannot edit is skipped and the footer counts saved
// and skipped. The mock's only editable procurement record is the entry-state one (WO-2026-007), so the range spans
// the row above it (top, source) and the entry row (target). EN/light and AR/dark.
const PM = '00000000-0000-4000-8000-000000001001';
const REVIEWER = '00000000-0000-4000-8000-000000001102';
const COL = '[data-col="f:order_status"]';
const CASES = [
  { locale: 'en', theme: 'light', note: (d: number, s: number) => `${d} cells saved, ${s} skipped (not editable)` },
  { locale: 'ar', theme: 'dark', note: (d: number, s: number) => `حُفظت ${d} خلية وتُخطيت ${s} (غير قابلة للتعديل)` },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    test.use({ viewport: { width: 1440, height: 1400 } });

    async function openRegister(page: Page, user: string) {
      await page.addInitScript(([l, t, k]) => {
        localStorage.setItem('pmis.locale', l);
        localStorage.setItem('pmis.theme', t);
        // once only: the script runs again on each navigation and must not wipe the app's own saved prefs
        if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ order: [], hidden: [], width: {} }));
      }, [c.locale, c.theme, `pmis.table.register-procurement.${user}`]);
      await login(page, user === PM ? 'pm' : 'reviewer');
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.locator('div[role="listitem"][data-testid^="reg-row-"]').first()).toBeVisible();
    }

    test('fill down copies the top cell into the editable rows below', async ({ page }) => {
      await openRegister(page, PM);
      const entry = page.locator('div[role="listitem"][data-state="entry"]');
      const top = entry.locator('xpath=preceding-sibling::div[@role="listitem"][1]');
      const topText = (await top.locator(COL).textContent()) ?? '';
      expect(topText).not.toBe('');
      await top.locator(COL).dispatchEvent('mousedown', { button: 0 });
      await entry.locator(COL).dispatchEvent('mousedown', { button: 0, shiftKey: true });
      await expect(page.getByTestId('reg-range-fill')).toBeVisible();
      await top.focus();
      await page.keyboard.press('Control+D');
      await expect(page.getByTestId('reg-range-note')).toHaveText(c.note(1, 0));
      await expect(page.locator('div[role="listitem"][data-state="entry"]').locator(COL)).toHaveText(topText);
    });

    test('a read-only user fills nothing', async ({ page }) => {
      await openRegister(page, REVIEWER);
      const entry = page.locator('div[role="listitem"][data-state="entry"]');
      const top = entry.locator('xpath=preceding-sibling::div[@role="listitem"][1]');
      const entryText = (await entry.locator(COL).textContent()) ?? '';
      await top.locator(COL).dispatchEvent('mousedown', { button: 0 });
      await entry.locator(COL).dispatchEvent('mousedown', { button: 0, shiftKey: true });
      await page.getByTestId('reg-range-fill').click();
      await expect(page.getByTestId('reg-range-note')).toHaveText(c.note(0, 1));
      await expect(page.locator('div[role="listitem"][data-state="entry"]').locator(COL)).toHaveText(entryText);
    });
  });
}
