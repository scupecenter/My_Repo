import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Item 30.1 (SUP-54 follow-through): the chart of a register, summing a money column, shows the shared currency format (LYD in English, د.ل in Arabic), like the list cells.
for (const locale of ['en', 'ar'] as const) {
  test(`${locale}: register chart of a money column shows the currency`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/registers/invoices?layout=chart&chm=amount');
    await expect(page.getByTestId('register-chart-card')).toBeVisible();
    const slices = page.getByTestId(/^register-chart-slice-/);
    await expect(slices.first()).toBeVisible();
    await expect(slices.first()).toContainText(locale === 'ar' ? 'د.ل' : 'LYD');
  });
}
