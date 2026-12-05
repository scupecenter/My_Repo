import { expect, test } from '@playwright/test';
import { login } from './helpers';

for (const locale of ['en', 'ar'] as const) {
  test(`currency display: the finance hub budget shows the shared LYD format (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/finance-hub');
    const card = page.getByTestId('fh-card-budget');
    await expect(card).toBeVisible();
    const site = page.getByTestId('fh-budget-row-site-00000000-0000-4000-8000-000000000a01');
    await expect(site).toContainText(locale === 'ar' ? 'د.ل' : 'LYD');
    await expect(site).toContainText(locale === 'ar' ? '17.500' : '17,500');
    const over = page.getByTestId('fh-budget-var-party-00000000-0000-4000-8000-000000000b01');
    await expect(over).toContainText(locale === 'ar' ? '11.000' : '11,000');
    await expect(over).toHaveClass(/text-lateInk/);
    await expect(card).not.toContainText('Amounts in');
    await card.screenshot({ path: `test-results/currency-budget-${locale}.png` });
  });
}
