import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-095 part 2: Settings > Data > System health, read only. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`system health page shows the checks (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('workspace.locale')) localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/data/health');
    await expect(page.getByTestId('health-status')).toBeVisible();
    await expect(page.getByTestId('health-check-database')).toBeVisible();
    await page.getByTestId('health-refresh').click();
    await expect(page.getByTestId('health-status')).toBeVisible();
    await page.screenshot({ path: `test-results/system-health-${c.locale}-${c.w}.png` });
  });
}
