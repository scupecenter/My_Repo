import { expect, test } from '@playwright/test';
import { login } from './helpers';
import { pickSelect } from './select';

// Low-stock draft purchase request (automation item 3), against the mock layer: EN/light and AR/dark. The Reorder tab flags an item under its level
// and offers a draft link that opens the new Procurement form with the remark filled.
for (const c of [{ locale: 'en', theme: 'light' }, { locale: 'ar', theme: 'dark' }] as const) {
  test(`low stock draft purchase request (${c.locale}/${c.theme})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await page.goto('/warehouse');
    await page.getByTestId('wh-tab-reorder').click();
    await pickSelect(page, page.getByTestId('wh-rl-add'), { label: 'ANT-900' });
    await page.getByTestId('wh-rl-level').fill('50');
    await page.getByTestId('wh-rl-dialog').getByRole('textbox').last().fill('Keep a buffer');
    await page.getByTestId('wh-rl-dialog-submit').click();
    const draft = page.getByTestId('wh-rl-draft-ANT-900');
    await expect(draft).toBeVisible();
    await page.getByTestId('wh-reorder').screenshot({ path: `test-results/lsd-1-reorder-${c.locale}.png` });
    await draft.click();
    await expect(page.getByTestId('reg-field-remark')).toHaveValue(/ANT-900/);
  });
}
