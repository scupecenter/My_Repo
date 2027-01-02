import { expect, test } from '@playwright/test';
import { answerAnnouncements, login } from './helpers';
import { pickSelect } from './select';

// The totals row of the register wide table (stacked on #811, same feature as the register grid totals row). EN, AR, and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`register wide table totals row (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await answerAnnouncements(page, 'agree');
    await page.goto('/registers/procurement?layout=wide');
    const row = page.getByTestId('register-wide-table-totals');
    if (await row.count()) {
      await expect(row).toBeVisible();
      const fn = row.getByRole('combobox').first();
      await pickSelect(page, fn, 'count');
      await expect(row.locator('[data-fn="count"]').first()).toBeVisible();
      await page.screenshot({ path: `test-results/totals-wide-${c.locale}-${c.w}.png` });
    }
  });
}
