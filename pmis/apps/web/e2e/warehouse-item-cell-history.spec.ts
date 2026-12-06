import { expect, test } from '@playwright/test';
import { answerAnnouncements, login } from './helpers';

// Item 30.4: the cell history popover on the Warehouse Items grid, behind the shared per-person
// "Cell history in tables" switch (off by default). EN and AR. The switch lives in
// Settings > Screens > Interface > "On this device"; here it is set straight into localStorage.

for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`warehouse item cell history (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => {
      localStorage.setItem('pmis.locale', l);
      localStorage.setItem('pmis.extra.cell_history', 'true');
    }, c.locale);
    await login(page, 'pm');
    await answerAnnouncements(page, 'agree');
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');

    await page.goto('/warehouse');
    const row = page.getByTestId('wh-item-ANT-900');
    await expect(row).toBeVisible();
    // The button reveals on hover/focus and opens the shared field history popover.
    const hist = row.getByTestId('field-history-uom');
    await expect(hist).toHaveCount(1);
    await row.hover();
    await hist.click();
    await expect(page.getByTestId('field-history-popover')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test(`warehouse item cells stay clean with the switch off (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => {
      localStorage.setItem('pmis.locale', l);
    }, c.locale);
    await login(page, 'pm');
    await answerAnnouncements(page, 'agree');
    await page.goto('/warehouse');
    await expect(page.getByTestId('wh-item-ANT-900')).toBeVisible();
    await expect(page.getByTestId('field-history-uom')).toHaveCount(0);
  });
}
