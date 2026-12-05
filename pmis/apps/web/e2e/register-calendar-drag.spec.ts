import { expect, test } from '@playwright/test';
import { login } from './helpers';

// E13 (R2-6): the register calendar takes a record dragged to another day. Read-only wiring check (no drop): the calendar opens with its items,
// the items carry the drag affordance, and the day cells are drop zones. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`register calendar drag wiring (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/registers/procurement');
    await page.getByTestId('register-layout-calendar').click();
    await expect(page).toHaveURL(/layout=calendar/);
    await expect(page.getByTestId('register-calendar')).toBeVisible({ timeout: 20000 });
    const item = page.getByTestId('register-calendar-item').first();
    await expect(item).toBeVisible();
    await expect(item).toHaveAttribute('aria-roledescription', /draggable|قابل/);
    await expect(page.locator('[data-date]').first()).toBeVisible();
    await page.getByTestId('register-calendar-next').click();
    await expect(page.getByTestId('register-calendar-title')).not.toHaveText('');
    await page.getByTestId('register-calendar').screenshot({ path: `test-results/register-calendar-${c.locale}.png` });
  });
}
