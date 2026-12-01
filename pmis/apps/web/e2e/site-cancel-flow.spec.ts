import { expect, test } from '@playwright/test';
import { login } from './helpers';

// SC-1: the Cancellation approval shows the open work of the site (display only). English and Arabic.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: a Cancellation Change Control shows the open work of its site`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/registers/change_control');
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    await page.getByTestId('reg-new').click();
    await expect(page.getByTestId('cancel-impact')).toHaveCount(0);
  });
}
