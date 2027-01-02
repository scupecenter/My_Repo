import { expect, test } from '@playwright/test';
import { login, saveSettingsBar, stepUp } from './helpers';

// N-095 part 1: the training mode banner. An admin turns it on; the banner shows on the app screens. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`training mode banner follows the setting (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('workspace.locale')) localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/data/training');
    await page.getByTestId('training-on').check();
    await page.getByTestId('training-text-en').fill('Training session');
    await page.getByTestId('training-text-ar').fill('جلسة تدريب');
    await saveSettingsBar(page, 'Training mode');
    await page.getByTestId('settings-save-bar-save').click(); // the page Save sits in the save bar: first click opens the review with the reason
    await page.getByTestId('settings-save-bar-reason').fill('Training mode');
    await page.getByTestId('settings-save-bar-save').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await expect(page.getByTestId('training-banner')).toBeVisible();
    await expect(page.getByTestId('training-banner')).toContainText(c.locale === 'ar' ? 'جلسة تدريب' : 'Training session');
    await expect(page.getByTestId('training-pill')).toBeVisible();
    await expect(page.getByTestId('training-banner-off')).toBeVisible();
    await page.screenshot({ path: `test-results/training-mode-${c.locale}-${c.w}.png` });
  });
}
