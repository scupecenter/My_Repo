import { expect, test } from '@playwright/test';
import { login } from './helpers';

for (const locale of ['en', 'ar'] as const) {
  test(`status updates: the team select reads the Settings list (${locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, locale);
    await login(page, 'pm');
    await page.goto('/status-updates');
    await page.getByTestId('status-new').click();
    await expect(page.getByTestId('status-dialog')).toBeVisible();
    await page.getByTestId('status-scope-team').click();
    const sel = page.getByTestId('status-team');
    await expect(sel).toBeVisible();
    await sel.click();
    await expect(page.getByRole('option')).toHaveCount(2);
    await expect(page.getByRole('option', { name: locale === 'ar' ? 'أعمال مدنية' : 'CW' })).toHaveCount(1);
    await expect(page.getByRole('option', { name: 'TE' })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByTestId('status-dialog').screenshot({ path: `test-results/status-team-${locale}.png` });
  });
}
