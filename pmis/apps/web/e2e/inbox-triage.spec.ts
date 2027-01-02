import { expect, test } from '@playwright/test';
import { login } from './helpers';

// UX-2: Inbox triage and its options in Settings > Screens > Interface. EN and AR. Read only here: nothing is saved.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`inbox triage (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/inbox');
    await expect(page.getByTestId('inbox-select-all')).toBeVisible();
    await expect(page.getByTestId('inbox-group')).toBeVisible();
    await page.goto('/admin/settings/screens/interface');
    await expect(page.getByTestId('ui-triage-later')).toBeVisible();
    await page.getByTestId('ui-triage').screenshot({ path: `test-results/inbox-triage-${c.locale}.png` });
  });
}
