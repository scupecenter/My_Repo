import { expect, test } from '@playwright/test';
import { login } from './helpers';

for (const locale of ['en', 'ar'] as const) {
  test(`warehouse materials flow tab: columns, differences and flags (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/warehouse?tab=flow');
    await expect(page.getByTestId('wh-flow')).toBeVisible();
    await expect(page.getByTestId('wh-flow-count')).toContainText('1/2');
    const table = page.getByTestId('wh-flow-table');
    await expect(table).toContainText(locale === 'ar' ? 'المستلم' : 'Received');
    const cable = page.getByTestId('wh-flow-CBL-01');
    await expect(cable).toBeVisible();
    await expect(cable).toContainText(locale === 'ar' ? '1.200' : '1,200');
    await expect(page.getByTestId('wh-flow-ODF-02')).toBeVisible();
    await page.getByTestId('wh-flow').screenshot({ path: `test-results/wh-flow-${locale}.png` });
  });
}
