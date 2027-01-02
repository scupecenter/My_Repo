import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-095 part 3: Settings > Data > Configuration changes, read only. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`configuration changes page opens and filters (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('workspace.locale')) localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/data/changes');
    await expect(page.getByTestId('page-config-changes')).toBeVisible();
    await page.getByTestId('cc-key').fill('ops.limits');
    await expect(page.getByTestId('page-config-changes')).toBeVisible();
    await page.screenshot({ path: `test-results/config-changes-${c.locale}-${c.w}.png` });
  });
}
