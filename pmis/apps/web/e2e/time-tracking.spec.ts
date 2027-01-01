import { expect, test } from '@playwright/test';
import { login } from './helpers';

// ENG-12: time tracking. An admin turns it on; a person opens the timesheet in My Work and sees the week. EN, AR and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`time tracking: setting and timesheet (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/time-tracking');
    const on = page.getByTestId('tts-enabled');
    if (!(await on.isChecked())) await on.check();
    // The timer lives on the server; the week page shows it only while allow_timer is on.
    const timerFlag = page.getByTestId('tts-allow_timer');
    if (!(await timerFlag.isChecked())) await timerFlag.check();
    if (await page.getByTestId('tts-save').isEnabled()) {
      await page.getByTestId('tts-save').click();
      await page.getByTestId('tts-dialog').getByRole('textbox').fill('Time tracking');
      await page.getByTestId('tts-dialog').getByRole('button').last().click();
      // The Screens settings save answers no step-up challenge; the dialog simply closes.
      await expect(page.getByTestId('tts-dialog')).toHaveCount(0);
    }
    await page.goto('/my-work/timesheet');
    await expect(page.getByTestId('tt-off')).toHaveCount(0);
    await expect(page.getByTestId('tt-timer')).toBeVisible();
    await expect(page.getByTestId('tt-grid')).toBeVisible();
    await page.screenshot({ path: `test-results/time-tracking-${c.locale}-${c.w}.png` });
  });
}
