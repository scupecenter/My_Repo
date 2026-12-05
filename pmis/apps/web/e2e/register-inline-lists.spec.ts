import { expect, test } from '@playwright/test';
import { login } from './helpers';

for (const locale of ['en', 'ar'] as const) {
  test(`settings lists: the register inline options are Settings lists (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/lists');
    await expect(page.getByTestId('page-lists')).toBeVisible();
    for (const code of ['ContractStatus', 'PermitStream', 'ExecutionMode', 'Delivery', 'YesMarker', 'ApprovalMarker']) {
      await expect(page.getByTestId(`lists-row-${code}`)).toBeVisible();
    }
    await page.getByTestId('lists-row-ContractStatus').click();
    await expect(page.getByText(locale === 'ar' ? 'موقوف' : 'Suspended').first()).toBeVisible();
    await expect(page.getByText(locale === 'ar' ? 'منتهي' : 'Expired').first()).toBeVisible();
    await page.getByTestId('page-lists').screenshot({ path: `test-results/register-inline-lists-${locale}.png` });
  });
}
