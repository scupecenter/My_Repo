import { expect, test } from '@playwright/test';
import { login } from './helpers';

// Report Center (contract 0.15.8618), against the mock layer: EN/light and AR/dark. Pick a ready report, view it, see the as-of stamp and the totals, switch to
// the chart, and find the download and print actions with their labels.
for (const c of [{ locale: 'en', theme: 'light', view: 'View', download: 'Download' }, { locale: 'ar', theme: 'dark', view: 'عرض', download: 'تنزيل' }] as const) {
  test(`report center: run a ready report, as-of stamp, display modes (${c.locale}/${c.theme})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await page.goto('/reports/center');
    await expect(page.getByTestId('page-report-center')).toBeVisible();
    await expect(page.getByTestId('rc-view')).toHaveAttribute('aria-label', c.view);
    await page.getByTestId('rc-view').click();
    await expect(page.getByTestId('rc-asof')).toBeVisible();
    await expect(page.getByTestId('rc-total')).toBeVisible();
    await expect(page.getByTestId('rc-download')).toHaveAttribute('aria-label', c.download);
    await expect(page.getByTestId('rc-pdf')).toBeVisible();
    await expect(page.getByTestId('rc-send-open')).toBeVisible();
    await expect(page.getByTestId('rc-log')).toBeVisible();
    await expect(page.getByTestId('rc-schedules')).toBeVisible();
    await page.getByTestId('rc-mode-chart').click();
    await expect(page.getByTestId('rc-chart')).toBeVisible();
    await page.getByTestId('page-report-center').screenshot({ path: `test-results/report-center-${c.locale}.png` });
    await page.goto('/admin/settings/data/reports');
    await expect(page.getByTestId('page-reports-settings')).toBeVisible();
    await expect(page.getByTestId('rs-row-limit')).toBeVisible();
  });
}
