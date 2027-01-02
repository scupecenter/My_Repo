import { expect, test } from '@playwright/test';
import { login } from './helpers';
import path from 'node:path';

// These specs drive the list grid; the site page opens on the Excel-like row by default (2026-11-08).
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { if (!localStorage.getItem('workspace.site.layout')) localStorage.setItem('workspace.site.layout', '"list"'); }); });

// Run with: SHOTS=1 npx playwright test e2e/screenshots.spec.ts
const OUT = path.resolve('../../design/screens/app');
test.skip(!process.env.SHOTS, 'screenshots are generated on demand');

for (const [locale, theme] of [['en', 'light'], ['ar', 'dark']] as const) {
  test(`screens ${locale} ${theme}`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [locale, theme]);
    await page.goto('/login');
    await page.screenshot({ path: `${OUT}/login-${locale}-${theme}.png` });
    await login(page, 'pm');
    await page.getByTestId('my-work-count-do_now').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/my-work-${locale}-${theme}.png` });
    await page.getByTestId('nav-approvals').click();
    await page.locator('[data-site="WM105"] [data-testid^="approval-open-"]').click();
    await page.getByTestId('approval-detail').getByText('WM105').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/approvals-${locale}-${theme}.png` });
    await page.getByTestId('nav-sites').click();
    await page.getByTestId('site-row-TR101').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/sites-${locale}-${theme}.png` });
    await page.getByTestId('site-row-BG105').click(); // a site mid-way, so the pipeline shows rings in several states
    await page.locator('[data-task]').first().waitFor();
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/site-page-${locale}-${theme}.png` });
    await page.getByTestId('pipe-node-te_pac').click();
    await page.locator('[data-state="entry"] [data-testid^="grid-open-"]').first().click();
    await page.getByTestId('task-drawer-body').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/task-drawer-${locale}-${theme}.png` });
    await page.keyboard.press('Escape');
    await page.getByTestId('nav-admin.users').click(); await page.getByTestId('people-tab-matrix').click();
    await page.getByTestId('matrix-row-site_release').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/matrix-${locale}-${theme}.png` });
    await expect(page.getByTestId('matrix-row-site_release')).toBeVisible();
  });
}
