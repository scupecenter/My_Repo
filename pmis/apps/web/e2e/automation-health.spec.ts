import { expect, test } from '@playwright/test';
import { login } from './helpers';

// S4: Automation and links health in Settings > Data. EN and AR. Read only.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`automation and links health (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/data/automation');
    await expect(page.getByTestId('page-automation-health')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('ah-card-orphans')).toBeVisible();
    await page.screenshot({ path: `test-results/automation-health-${c.locale}.png` });
  });
}
