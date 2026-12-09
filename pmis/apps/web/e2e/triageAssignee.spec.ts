import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Intake triage assignee (automation item m165 a), against the mock layer: EN/light and AR/dark. A pending issue names the person an
// assignment rule offered it to, the drawer still lets the reviewer decide, and the "Assigned to me" filter keeps that person's queue.
for (const c of [{ locale: 'en', theme: 'light' }, { locale: 'ar', theme: 'dark' }] as const) {
  test(`triage assignee: drawer line and Mine filter (${c.locale}/${c.theme})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await page.goto('/registers/issues?triage_assignee=me');
    // reg-row-no (the row-number span) also starts with reg-row-, so the rows are told apart by their data-state
    const rows = page.locator('[data-testid^="reg-row-"][data-state]');
    await expect(rows.first()).toBeVisible();
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    await expect(page.getByTestId('reg-triage-assignee')).toContainText('Demo User 01');
    await expect(page.getByTestId('triage-accept')).toBeVisible();
    await page.getByTestId('reg-triage').screenshot({ path: `test-results/triage-assignee-${c.locale}.png` });
  });
}
