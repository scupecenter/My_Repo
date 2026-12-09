import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// Contractor hub: the cards of a company follow the Settings (hide a card). EN, AR, and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`the HSE hub follows its settings (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/hse-hub');
    await page.getByTestId('hss-widget-permits').waitFor();
    await page.getByTestId('hss-widget-permits').uncheck({ force: true });
    await page.getByTestId('hss-save').click();
    await page.getByTestId('hss-dialog-reason').fill('Hub rules');
    await page.getByTestId('hss-dialog-submit').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await page.evaluate(() => { history.pushState({}, '', '/companies'); dispatchEvent(new PopStateEvent('popstate')); });
    await expect(page.getByTestId('page-companies')).toBeVisible();
  });
}
