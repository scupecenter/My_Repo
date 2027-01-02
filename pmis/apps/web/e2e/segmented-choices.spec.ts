import { expect, test } from '@playwright/test';
import { login } from './helpers';

// LI-8 follow-up: the segmented choice control (IconSegmented) in place of short dropdowns, here the scope choice of Settings > My Work > Daily Plan.
// EN and AR. No save: the pick stays in the form.
const CASES = [
  { locale: 'en', mine: 'My regions (where I hold the Daily Plan)', all: 'Every region I can see' },
  { locale: 'ar', mine: 'مناطقي (حيث أحمل الخطة اليومية)', all: 'كل المناطق التي أراها' },
] as const;

for (const c of CASES) {
  test(`segmented choice: daily plan scope (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/daily-plan');
    await expect(page.getByTestId('page-daily-plan-settings')).toBeVisible({ timeout: 20000 });
    const group = page.getByTestId('dps-scope');
    await expect(group).toBeVisible();
    await expect(group.getByRole('radio', { name: c.mine })).toBeVisible();
    await expect(group.getByRole('radio', { name: c.all })).toBeVisible();
    await page.getByTestId('dps-scope-all').click();
    await expect(page.getByTestId('dps-scope-all')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('dps-scope-mine')).toHaveAttribute('aria-checked', 'false');
    await group.screenshot({ path: `test-results/segmented-choices-${c.locale}.png` });
  });
}
