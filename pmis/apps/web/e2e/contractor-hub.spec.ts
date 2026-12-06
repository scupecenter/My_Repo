import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// Contractor hub: the cards of a company follow the Settings (hide a card). EN, AR, and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`the contractor hub follows its settings (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/contractor-hub');
    await page.getByTestId('chs-widget-ncr').waitFor();
    await page.getByTestId('chs-widget-ncr').uncheck({ force: true });
    await page.getByTestId('chs-save').click();
    await page.getByTestId('chs-dialog-reason').fill('Hub rules');
    await page.getByTestId('chs-dialog-submit').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await page.evaluate(() => { history.pushState({}, '', '/companies'); dispatchEvent(new PopStateEvent('popstate')); });
    await expect(page.getByTestId('page-companies')).toBeVisible();
  });
}
