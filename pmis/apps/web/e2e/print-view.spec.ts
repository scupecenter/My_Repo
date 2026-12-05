import { expect, test } from '@playwright/test';
import { login } from './helpers';

// E15: Print / Save as PDF of a view (here Warehouse) and the Print and PDF settings section. The menu item is never clicked (it opens the
// browser print dialog), so nothing prints. EN and AR.
const CASES = [
  { locale: 'en', label: 'Print / Save as PDF' },
  { locale: 'ar', label: 'طباعة / حفظ PDF' },
] as const;

for (const c of CASES) {
  test(`print or save as PDF: menu item and settings (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/warehouse');
    await expect(page.getByTestId('page-warehouse')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('more-menu').click();
    await expect(page.getByTestId('more-panel')).toBeVisible();
    await expect(page.getByTestId('print-view')).toHaveAttribute('title', c.label);
    await page.keyboard.press('Escape');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-print')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('ui-print').screenshot({ path: `test-results/print-settings-${c.locale}.png` });
  });
}
