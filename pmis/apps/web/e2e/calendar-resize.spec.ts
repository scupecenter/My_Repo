import { expect, test } from '@playwright/test';
import { login } from './helpers';

// E14: the register calendar has an End date field in the Layout panel (kept in the URL). EN and AR. Read only: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`register calendar end date field (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/registers/procurement?layout=calendar');
    await expect(page.getByTestId('register-calendar')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('register-view').click();
    await expect(page.getByTestId('register-calendar-end')).toBeVisible();
    await page.screenshot({ path: `test-results/calendar-resize-${c.locale}.png` });
  });
}
