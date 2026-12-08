import { expect, test } from '@playwright/test';
import { login } from './helpers';

// On-Air board of the regions (N-115): the card on the dashboard and its Settings switch. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`On-Air board: shown, then hidden by the switch (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('sham.locale')) localStorage.setItem('sham.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/dashboard');
    await expect(page.getByTestId('dash-onair-board')).toBeVisible();
    await page.screenshot({ path: `test-results/onair-board-${c.locale}-${c.w}.png` });
    await page.goto('/admin/settings/screens/motion');
    await page.getByTestId('motion-onair-board').uncheck();
    await page.goto('/dashboard');
    await expect(page.getByTestId('dash-onair-board')).toHaveCount(0);
  });
}
