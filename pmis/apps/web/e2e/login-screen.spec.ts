import { expect, test } from '@playwright/test';
import { login, saveSettingsBar, stepUp } from './helpers';

// N-104 to N-107: the sign-in screen layout, panel, frozen notice and the settings preview. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`login screen follows its settings, with a preview (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('workspace.locale')) localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/login');
    await page.getByTestId('lp-panel-title-en').fill('Site delivery');
    await page.getByTestId('lp-panel-title-ar').fill('تسليم المواقع');
    await page.getByTestId('lp-frozen-on').check();
    await page.getByTestId('lp-preview-open').click();
    await expect(page.getByTestId('lp-prev-frame')).toBeVisible();
    await page.getByTestId('lp-prev-theme-dark').click();
    await expect(page.getByTestId('lp-prev-frame')).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('lp-preview-submit').click();
    await saveSettingsBar(page, 'Login screen');
    await page.getByTestId('settings-save-bar-save').click(); // the page Save sits in the save bar: first click opens the review with the reason
    await page.getByTestId('settings-save-bar-reason').fill('Login screen');
    await page.getByTestId('settings-save-bar-save').click();
    await stepUp(page);
    await expect(page.getByTestId('toast').first()).toBeVisible();
    await page.evaluate(() => { history.pushState({}, '', '/login'); dispatchEvent(new PopStateEvent('popstate')); });
    await expect(page.getByTestId('auth-frozen-continue')).toBeVisible();
    await page.screenshot({ path: `test-results/login-frozen-${c.locale}-${c.w}.png` });
    await page.getByTestId('auth-frozen-continue').click();
    await expect(page.getByTestId('login-form')).toBeVisible();
    if (c.w >= 1024) await expect(page.getByTestId('auth-panel-title')).toHaveText(c.locale === 'ar' ? 'تسليم المواقع' : 'Site delivery');
    await page.screenshot({ path: `test-results/login-screen-${c.locale}-${c.w}.png` });
  });
}
