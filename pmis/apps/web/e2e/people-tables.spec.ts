import { expect, test } from '@playwright/test';
import { login } from './helpers';

// V-5: Users and Assignments on the standard table. EN and AR. Read only.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`people tables (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/users');
    await expect(page.getByTestId('users-list-layout')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('users-search')).toBeVisible();
    await page.getByTestId('users-list-toolbar').screenshot({ path: `test-results/people-users-${c.locale}.png` });
    await page.goto('/admin/assignments');
    await expect(page.getByTestId('assignments-table-layout')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('assignments-table-toolbar').screenshot({ path: `test-results/people-assign-${c.locale}.png` });
  });
}
