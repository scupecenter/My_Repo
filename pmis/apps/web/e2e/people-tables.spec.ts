import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers';

// The list re-renders while its first page loads, which detaches the toolbar mid-screenshot. Wait for the network to settle, then retry the shot until the element holds still.
async function shot(page: Page, testId: string, path: string) {
  await page.waitForLoadState('networkidle');
  await expect(async () => {
    await page.getByTestId(testId).screenshot({ path, timeout: 5000 });
  }).toPass({ timeout: 20000 });
}

// V-5: Users and Assignments on the standard table. EN and AR. Read only.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`people tables (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/users');
    await expect(page.getByTestId('users-list-layout')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('users-search')).toBeVisible();
    await shot(page, 'users-list-toolbar', `test-results/people-users-${c.locale}.png`);
    await page.goto('/admin/assignments');
    await expect(page.getByTestId('assignments-table-layout')).toBeVisible({ timeout: 20000 });
    await shot(page, 'assignments-table-toolbar', `test-results/people-assign-${c.locale}.png`);
  });
}
