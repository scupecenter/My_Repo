import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Assignment rules (automation centre): add a rule for a person, switch it off and remove it. EN, AR, and a 390px phone.
for (const c of [{ locale: 'en', w: 1280 }, { locale: 'ar', w: 1280 }, { locale: 'en', w: 390 }] as const) {
  test(`assignment rules follow the automation centre (${c.locale}, ${c.w}px)`, async ({ page }) => {
    await page.setViewportSize({ width: c.w, height: 900 });
    await page.addInitScript((l) => { if (!localStorage.getItem('pmis.locale')) localStorage.setItem('pmis.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/alerts/automation');
    await page.getByTestId('assign-empty').waitFor();
    await page.getByTestId('assign-add').click();
    await expect(page.getByTestId('assign-save')).toBeDisabled();
    await page.getByTestId('assign-search').fill('10');
    await page.getByTestId(/^assign-pick-/).first().click();
    await page.getByTestId('assign-key').fill('site-visit');
    await page.getByTestId('assign-save').click();
    const row = page.getByTestId(/^assign-rule-/).first();
    await expect(row).toBeVisible();
    const id = (await row.getAttribute('data-testid'))!.replace('assign-rule-', '');
    await page.getByTestId(`assign-toggle-${id}`).click();
    await expect(page.getByTestId(`assign-toggle-${id}`)).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId(`assign-remove-${id}`).click();
    await expect(page.getByTestId('assign-empty')).toBeVisible();
  });
}
