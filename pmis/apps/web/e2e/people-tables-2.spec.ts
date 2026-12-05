import { expect, test } from '@playwright/test';
import { login } from './helpers';

// V-5 follow-up: the secondary Users tables on the standard table. EN and AR. Read only.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`people secondary tables (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    for (const v of ['invitations', 'departments', 'email_changes', 'phone_changes']) {
      await page.goto(`/admin/users?view=${v}`);
      await expect(page.locator('[data-testid$="-layout"]').first()).toBeVisible({ timeout: 20000 });
    }
    await page.screenshot({ path: `test-results/people-secondary-${c.locale}.png` });
  });
}
