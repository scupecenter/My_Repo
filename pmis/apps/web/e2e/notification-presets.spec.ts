import { expect, test } from '@playwright/test';
import { login } from './helpers';

// FT-24 (contract 0.15.4269): Profile > Notification presets and the daily due-date summary. EN and AR. The mock door answers here.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`profile presets and due summary (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/profile');
    const sec = page.getByTestId('profile-presets');
    await expect(sec).toBeVisible();
    await expect(page.getByTestId('ntp-select-email')).toHaveValue('default');
    await page.getByTestId('ntp-select-email').selectOption('focused');
    await page.getByTestId('ntp-apply-email').click();
    await expect(page.getByTestId('ntp-apply-email')).toBeDisabled();
    await expect(page.getByTestId('ntp-select-email')).toHaveValue('focused');
    // custom needs at least one type on
    await page.getByTestId('ntp-select-inbox').selectOption('custom');
    await expect(page.getByTestId('ntp-apply-inbox')).toBeDisabled();
    await page.getByTestId('ntp-type-inbox-task_assigned').check();
    await page.getByTestId('ntp-apply-inbox').click();
    await expect(page.getByTestId('ntp-type-inbox-task_assigned')).toBeChecked();
    // due summary: off by default, then on at 07:00
    await expect(page.getByTestId('ntp-due-enabled')).not.toBeChecked();
    await expect(page.getByTestId('ntp-due-hour')).toBeDisabled();
    await page.getByTestId('ntp-due-enabled').check();
    await page.getByTestId('ntp-due-hour').selectOption('7');
    await sec.screenshot({ path: `test-results/notification-presets-${c.locale}.png` });
    await page.getByTestId('ntp-due-save').click();
    await expect(page.getByTestId('ntp-due-save')).toBeDisabled();
    await expect(page.getByTestId('ntp-due-hour')).toHaveValue('7');
  });
}
