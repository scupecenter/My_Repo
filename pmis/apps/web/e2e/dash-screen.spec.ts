import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DB-P16: the Dashboard screen card (preview, option list, reset) is the top card of Settings > Screens > Dashboard. English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: dashboard screen card shows the preview and the options`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/screens/dashboard');
    await expect(page.getByTestId('page-dsc')).toBeVisible();
    await expect(page.getByTestId('dsc-preview-count')).toBeVisible();
    await expect(page.getByTestId('dsc-dash_print-card_csv')).toBeVisible();
    await expect(page.getByTestId('dsc-reset')).toBeDisabled();
  });
}
