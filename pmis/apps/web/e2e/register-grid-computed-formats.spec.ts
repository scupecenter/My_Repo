import { expect, test } from '@playwright/test';
import { login } from './helpers';

// XL-6 e4 (docs/plans/specs/register-calculated-columns.md): the rest of the grid surfaces take a computed column like
// the number it stores - conditional formatting (scales and data bars), the dashboard number format in the cell text,
// and a read-only display in the record editor (the server trigger would overwrite anything typed). The mock
// procurement register carries pr_to_po (7 on PR-2026-015, 3 on PR-2026-061, blank elsewhere). EN/light and AR/dark.
const PM = '00000000-0000-4000-8000-000000001001';
const PREFS_KEY = `pmis.table.register-procurement.${PM}`;
const CASES = [
  { locale: 'en', theme: 'light', low: 'Red', high: 'Green' },
  { locale: 'ar', theme: 'dark', low: 'أحمر', high: 'أخضر' },
] as const;

for (const c of CASES) {
  test.describe(`${c.locale}/${c.theme}`, () => {
    // like the b4 spec: the panel of views plus the rules form is taller than the default viewport
    test.use({ viewport: { width: 1440, height: 1400 } });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(([l, t, k]) => {
        localStorage.setItem('pmis.locale', l);
        localStorage.setItem('pmis.theme', t);
        if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ order: [], hidden: [], width: {} }));
      }, [c.locale, c.theme, PREFS_KEY]);
      await login(page, 'pm');
    });

    test('a color scale paints the computed column like a number', async ({ page }) => {
      await page.getByTestId('nav-procurement').click();
      await expect(page.getByTestId('page-register-procurement')).toBeVisible();
      await expect(page.locator('[data-testid^="reg-row-"]').first()).toBeVisible();
      const fmt = page.getByTestId('register-view-format');
      await page.getByTestId('register-view').click();
      await fmt.getByTestId('register-view-format-col').selectOption('f:pr_to_po');
      // the scale op is only offered when the column types as a number
      await fmt.getByTestId('register-view-format-op').selectOption('scale');
      await fmt.getByTestId('register-view-format-tone-red').check({ force: true });
      await fmt.getByTestId('register-view-format-tone2-green').check({ force: true });
      await fmt.getByTestId('register-view-format-add').click();
      await page.keyboard.press('Escape');
      const scaled = page.locator('[data-col="f:pr_to_po"][data-scale]');
      await expect(scaled).toHaveCount(2);
      expect(await scaled.first().getAttribute('style')).toContain('color-mix');
    });

    test('the record editor shows a computed field read-only', async ({ page }) => {
      await page.goto('/registers/procurement?record=new');
      await expect(page.getByTestId('reg-view-pr_to_po')).toHaveText('—');
      await expect(page.locator('input#reg-field-pr_to_po')).toHaveCount(0);
    });
  });
}
