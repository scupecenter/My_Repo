import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Grid Excel features, batch 4 (spec docs/plans/specs/grid-excel-features.md): color scales and data bars in the
// conditional formatting of a register grid (Layout panel > Formatting, per person, display only, no contract change).
// The receipt_pct column of the mock register holds 80, 45 and 10 over three of its six records, so the shares of the
// range [10, 80] are 100%, 50% and 0%. The column starts hidden: the seed below shows every column (once - the script
// runs again on each navigation). EN/light and AR/dark.
const PM = '00000000-0000-4000-8000-000000001001';
const PREFS_KEY = `pmis.table.register-procurement.${PM}`;
const CASES = [
  { locale: 'en', theme: 'light', low: 'Red', high: 'Green', bar: 'Blue' },
  { locale: 'ar', theme: 'dark', low: 'أحمر', high: 'أخضر', bar: 'أزرق' },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    // the panel of twelve views plus the rules form is taller than the default viewport; a tall viewport keeps the
    // lower controls inside it (the popover tracks its anchor, so scrolling it here only fights the positioning)
    test.use({ viewport: { width: 1440, height: 1400 } });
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

    test('a color scale and a data bar paint the numeric column of the loaded rows', async ({ page }) => {
      const fmt = page.getByTestId('register-view-format');
      // a two-tone scale over the column's range
      await page.getByTestId('register-view').click();
      await fmt.getByTestId('register-view-format-col').selectOption('f:receipt_pct');
      await fmt.getByTestId('register-view-format-op').selectOption('scale');
      await fmt.getByTestId('register-view-format-tone-red').check({ force: true });
      await fmt.getByTestId('register-view-format-tone2-green').check({ force: true });
      await fmt.getByTestId('register-view-format-add').click();
      await page.keyboard.press('Escape');
      const scaled = page.locator('[data-col="f:receipt_pct"][data-scale]');
      await expect(scaled).toHaveCount(3);
      const bg = await scaled.first().getAttribute('style');
      expect(bg).toContain('color-mix');
      // the rule row shows both tones
      await page.getByTestId('register-view').click();
      const rule0 = fmt.getByTestId('register-view-format-rule-0');
      await expect(rule0.locator('[data-tone="red"]')).toBeVisible();
      await expect(rule0.locator('[data-tone="green"]')).toBeVisible();
      // a data bar joins it: one bar per numeric cell, the width the share of the range
      // (the panel remounts on open: the column is back to the first one, a text column without the visual ops)
      await fmt.getByTestId('register-view-format-col').selectOption('f:receipt_pct');
      await fmt.getByTestId('register-view-format-op').selectOption('databar');
      await fmt.getByTestId('register-view-format-tone-blue').check({ force: true });
      await fmt.getByTestId('register-view-format-add').click();
      await page.keyboard.press('Escape');
      const bars = page.locator('[data-col="f:receipt_pct"] [data-databar]');
      await expect(bars).toHaveCount(3);
      const widths = (await bars.evaluateAll((els) => els.map((el) => (el as HTMLElement).style.width))).sort();
      expect(widths).toEqual(['0%', '100%', '50%']);
      // removing the rules takes the paint away
      await page.getByTestId('register-view').click();
      await fmt.getByTestId('register-view-format-del-1').click();
      await fmt.getByTestId('register-view-format-del-0').click();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-col="f:receipt_pct"][data-scale]')).toHaveCount(0);
      await expect(page.locator('[data-col="f:receipt_pct"] [data-databar]')).toHaveCount(0);
    });
  });
}
