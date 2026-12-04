import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-114: after Back, a long page comes back where it was. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`scroll position comes back after Back (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 500 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-extra-remember_scroll')).toBeAttached();
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.waitForTimeout(400);
    await page.goto('/dashboard');
    await page.goBack();
    await expect(page.getByTestId('ui-extras')).toBeAttached();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
    await page.getByTestId('ui-extra-remember_scroll').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/scroll-memory-${c.locale}-${c.w}.png` });
  });
}
