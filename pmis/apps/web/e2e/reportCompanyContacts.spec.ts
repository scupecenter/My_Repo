import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Report Center step 7 (contract 0.15.8404), against the mock layer, EN/light and AR/dark: the send dialog says contacts are off, and Settings > Reports holds the switch.
for (const c of [{ locale: 'en', theme: 'light' }, { locale: 'ar', theme: 'dark' }] as const) {
  test(`report company contacts: OFF by default, switch in Settings (${c.locale}/${c.theme})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await page.goto('/reports/center');
    // the actions bar (with rc-send-open) renders only after a report has run
    await expect(page.getByTestId('rc-report')).not.toHaveValue('');
    await page.getByTestId('rc-view').click();
    await page.getByTestId('rc-send-open').click();
    await expect(page.getByTestId('rc-send-contacts-off')).toBeVisible();
    await page.goto('/admin/settings/data/reports');
    await expect(page.getByTestId('rs-contacts')).toBeVisible();
    await expect(page.getByTestId('rs-contacts-toggle')).toBeVisible();
    await page.getByTestId('rs-contacts').screenshot({ path: `test-results/report-contacts-${c.locale}.png` });
  });
}
