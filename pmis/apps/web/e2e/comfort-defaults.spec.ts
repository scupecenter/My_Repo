import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// Comfort switches (migration 1622): an admin turns the skip link off for everyone; the device choice still wins. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`comfort default follows the admin setting and the own choice wins (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-comfort-defaults')).toBeVisible();
    await page.getByTestId('ui-comfort-skip_link').uncheck();
    await page.getByTestId('ui-comfort-save').click();
    await page.getByTestId('ui-comfort-dialog-reason').fill('Owner decision');
    await page.getByTestId('ui-comfort-dialog-submit').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await expect(page.getByTestId('ui-extra-skip_link')).not.toBeChecked();
    await expect(page.getByTestId('skip-link')).toHaveCount(0);
    await page.getByTestId('ui-extra-skip_link').check();
    await expect(page.getByTestId('skip-link')).toHaveCount(1);
    await page.getByTestId('ui-extra-skip_link-reset').click();
    await expect(page.getByTestId('skip-link')).toHaveCount(0);
    await page.getByTestId('ui-comfort-skip_link').check();
    await page.getByTestId('ui-comfort-save').click();
    await page.getByTestId('ui-comfort-dialog-reason').fill('Owner decision');
    await page.getByTestId('ui-comfort-dialog-submit').click();
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await page.screenshot({ path: `test-results/comfort-defaults-${c.locale}-${c.w}.png` });
  });
}
