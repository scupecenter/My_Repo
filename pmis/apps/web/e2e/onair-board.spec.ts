import { expect, test } from '@playwright/test';
import { login } from './helpers';

// On-Air board of the regions (N-115): the card on the dashboard and its Settings switch. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`On-Air board: shown, then hidden by the switch (${c.locale}, ${c.w}px)`, async ({ page }) => {
    // Five full navigations, each waiting for its lazy route chunk (N-020) in the dev server: the Settings
    // chunk alone took 13-17 s per visit under parallel workers (measured 2026-12-15), so the three switch
    // visits plus two dashboard visits outlast the 60 s default while every assertion itself passes.
    test.setTimeout(120_000);
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('workspace.locale')) localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    // Self-contained switch state: a previous variant (or a shared browser profile) may have left the board off.
    await page.goto('/admin/settings/screens/motion');
    await page.getByTestId('motion-onair-board').check();
    await page.goto('/dashboard');
    await expect(page.getByTestId('dash-onair-board')).toBeVisible({ timeout: 30000 });
    await page.screenshot({ path: `test-results/onair-board-${c.locale}-${c.w}.png` });
    await page.goto('/admin/settings/screens/motion');
    await page.getByTestId('motion-onair-board').uncheck();
    await page.goto('/dashboard');
    await expect(page.getByTestId('dash-onair-board')).toHaveCount(0);
    // Restore the default so no later test inherits the board switched off. The switch-on path is already
    // proven above; restoring is cleanup, so write the same browser preference the switch writes instead of
    // a third full Settings navigation.
    await page.evaluate(() => localStorage.setItem('workspace.onair_board', 'true'));
  });
}
