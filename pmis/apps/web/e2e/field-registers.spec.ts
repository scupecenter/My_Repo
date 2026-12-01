import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// Offline register entry: an admin opens a register in Settings > Field mode, and the Field screen offers it. EN, AR, and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`field mode offers the registers chosen in Settings (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/field-mode');
    const on = page.getByTestId('fps-enabled');
    await on.waitFor();
    if (!(await on.isChecked())) await on.check({ force: true });
    await page.getByTestId('fps-registers').locator('input[type=checkbox]:not([disabled])').first().check({ force: true });
    await page.getByTestId('fps-save').click();
    await page.getByTestId('fps-dialog-reason').fill('Offline register entry');
    await page.getByTestId('fps-dialog-submit').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await page.evaluate(() => { history.pushState({}, '', '/field'); dispatchEvent(new PopStateEvent('popstate')); });
    await page.getByTestId('field-tab-registers').click();
    await expect(page.getByTestId('field-registers')).toBeVisible();
  });
}
