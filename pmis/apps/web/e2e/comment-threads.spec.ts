import { expect, test } from '@playwright/test';
import { login } from './helpers';

// N-062: Settings > Alerts > Comment threads is on by default; a change enables Save (not saved here, so the shared system is left as found). EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`comment threads settings: on by default, a change enables Save (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('workspace.locale', l); }, c.locale);
    await login(page, 'pm');
    await page.goto('/admin/settings/alerts/threads');
    await expect(page.getByTestId('page-comment-threads')).toBeVisible();
    await expect(page.getByTestId('threads-enabled')).toBeChecked();
    await expect(page.getByTestId('threads-save')).toBeDisabled();
    await page.getByTestId('threads-notify').uncheck();
    await expect(page.getByTestId('threads-save')).toBeEnabled();
    await page.screenshot({ path: `test-results/comment-threads-${c.locale}.png` });
  });
}
