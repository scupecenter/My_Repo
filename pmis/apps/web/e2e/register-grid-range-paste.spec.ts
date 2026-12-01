import { expect, test, type Locator, type Page } from '@playwright/test';
import { login } from './helpers';

// Grid Excel features, XL-4 batch c2 (spec docs/plans/specs/grid-excel-features.md, S5): paste on a register grid.
// Clipboard text lands from the top left cell of the selection; one value on a range fills the range. Every written
// cell goes through the register one-cell save (one save per record); a cell the user cannot edit is skipped and the
// footer counts saved and skipped. The mock's only editable procurement record is the entry-state one (WO-2026-007);
// the reviewer reads the register but holds no edit level. EN/light and AR/dark.
const PM = '00000000-0000-4000-8000-000000001001';
const REVIEWER = '00000000-0000-4000-8000-000000001102';
const COL = '[data-col="f:order_status"]';
const CASES = [
  { locale: 'en', theme: 'light', note: (d: number, s: number) => `${d} cells saved, ${s} skipped (not editable)` },
  { locale: 'ar', theme: 'dark', note: (d: number, s: number) => `حُفظت ${d} خلية وتُخطيت ${s} (غير قابلة للتعديل)` },
] as const;

/** The entry row (editable) and a neighbour row (not editable), whichever side has one. */
async function pair(page: Page): Promise<{ a: Locator; b: Locator }> {
  const entry = page.locator('div[role="listitem"][data-state="entry"]');
  await expect(entry).toHaveCount(1);
  const after = entry.locator('xpath=following-sibling::div[@role="listitem"][1]');
  return (await after.count()) > 0
    ? { a: entry, b: after }
    : { a: entry.locator('xpath=preceding-sibling::div[@role="listitem"][1]'), b: entry };
}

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

    test('a pasted block saves the editable cells and skips the rest', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openRegister(page, PM);
      const note = page.getByTestId('reg-range-note');
      let { a, b } = await pair(page);
      // a two-cell block over the entry row (editable) and its neighbour (not editable)
      await a.locator(COL).dispatchEvent('mousedown', { button: 0 });
      await b.locator(COL).dispatchEvent('mousedown', { button: 0, shiftKey: true });
      await page.evaluate(() => navigator.clipboard.writeText('Issued\nIssued'));
      await a.focus();
      await page.keyboard.press('Control+V');
      await expect(note).toHaveText(c.note(1, 1));
      const entry = page.locator('div[role="listitem"][data-state="entry"]');
      await expect(entry.locator(COL)).toHaveText('Issued');
      // one value pasted on a range fills the range: back to Open, the neighbour skips
      ({ a, b } = await pair(page));
      await a.locator(COL).dispatchEvent('mousedown', { button: 0 });
      await b.locator(COL).dispatchEvent('mousedown', { button: 0, shiftKey: true });
      await page.evaluate(() => navigator.clipboard.writeText('Open'));
      await a.focus();
      await page.keyboard.press('Control+V');
      await expect(note).toHaveText(c.note(1, 1));
      await expect(entry.locator(COL)).toHaveText('Open');
    });

    test('a read-only user pastes nothing', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openRegister(page, REVIEWER);
      const { a, b } = await pair(page);
      await a.locator(COL).dispatchEvent('mousedown', { button: 0 });
      await b.locator(COL).dispatchEvent('mousedown', { button: 0, shiftKey: true });
      await page.evaluate(() => navigator.clipboard.writeText('Issued'));
      await a.focus();
      await page.keyboard.press('Control+V');
      await expect(page.getByTestId('reg-range-note')).toHaveText(c.note(0, 2));
      await expect(page.locator('div[role="listitem"][data-state="entry"]').locator(COL)).toHaveText('Open');
    });
  });
}
