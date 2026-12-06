import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// Inbox pattern: the automatic selection is set in Settings. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`the inbox pattern follows its settings (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/inbox-pattern');
    await page.getByTestId('ips-auto').check({ force: true });
    await page.getByTestId('ips-save').click();
    await page.getByTestId('ips-dialog-reason').fill('Same pattern');
    await page.getByTestId('ips-dialog-submit').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
  });
}
