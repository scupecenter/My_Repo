import { expect, test } from '@playwright/test';
import { answerAnnouncements, login } from './helpers';

// Item 30.5: the shared person filter on the holder workload. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`workload person filter (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await answerAnnouncements(page, 'agree');
    await expect(page.locator('html')).toHaveAttribute('dir', c.locale === 'ar' ? 'rtl' : 'ltr');

    await page.goto('/workload');
    const table = page.getByTestId('workload-table');
    await expect(table).toBeVisible();
    const rows = table.locator('[data-testid^="workload-row-"]');
    const all = await rows.count();
    expect(all).toBeGreaterThan(1);
    const filter = page.getByTestId('person-filter');
    const opt = filter.locator('option').nth(1);
    const val = await opt.getAttribute('value');
    await filter.selectOption(val!);
    await expect(table.locator('[data-testid^="workload-row-"]')).toHaveCount(1);
    await filter.selectOption('');
    await expect(table.locator('[data-testid^="workload-row-"]')).toHaveCount(all);
  });
}
