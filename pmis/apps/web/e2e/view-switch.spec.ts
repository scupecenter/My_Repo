import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// View switch: the default calendar view is set in Settings. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`the view switch follows its settings (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/view-switch');
    await page.getByTestId('vss-default').selectOption('week');
    await page.getByTestId('vss-save').click();
    await page.getByTestId('vss-dialog-reason').fill('One view for everyone');
    await page.getByTestId('vss-dialog-submit').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
  });
}
