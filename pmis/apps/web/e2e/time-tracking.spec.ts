import { expect, test } from '@playwright/test';
import { login, stepUp } from './helpers';

// N-056: time tracking. An admin turns it on; a person opens My timesheet and sees the week. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`time tracking: setting and timesheet (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/workflow/time');
    const on = page.getByTestId('time-enabled');
    if (!(await on.isChecked())) {
      await on.check();
      await page.getByTestId('time-save').click();
      await page.getByTestId('time-dialog-reason').fill('Time tracking');
      const saved = page.waitForResponse((r) => r.url().includes('/settings/time-tracking') && r.request().method() === 'PUT' && r.ok());
      await page.getByTestId('time-dialog-submit').click();
      await stepUp(page);
      await saved;
    }
    // The mock keeps its data in memory, so a full reload would forget the setting: move inside the app.
    await page.evaluate(() => { window.history.pushState({}, '', '/timesheet'); window.dispatchEvent(new PopStateEvent('popstate')); });
    await expect(page.getByTestId('timesheet-off')).toHaveCount(0);
    await expect(page.getByTestId('timer-box')).toBeVisible();
    await expect(page.getByTestId('week-box')).toBeVisible();
    await page.screenshot({ path: `test-results/time-tracking-${c.locale}-${c.w}.png` });
  });
}
