import { expect, test } from '@playwright/test';
import path from 'node:path';
import { login } from './helpers';

// Run with: SHOTS=1 npx playwright test e2e/screenshotsPrimer.spec.ts
// Primer profile on the Dashboard and the PMO portfolio dashboard; EN/AR, light/dark.
// The profile is applied as data-brand=primer after login (the same preview the brand
// screenshots use), so the shots prove the presentation under the seventh profile.
const OUT = process.env.SHOTS_OUT ?? path.resolve('../../design/screens/primer');
test.skip(!process.env.SHOTS, 'screenshots are generated on demand');

for (const locale of ['en', 'ar'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`primer dashboard ${locale} ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript(([l, t]) => { localStorage.setItem('sham.locale', l); localStorage.setItem('sham.theme', t); localStorage.setItem('sham.brand', 'primer'); }, [locale, theme]);
      await login(page, 'pm');
      await page.goto('/dashboard');
      await page.getByTestId('page-dashboard').waitFor({ timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(1500);
      await page.evaluate(() => document.documentElement.setAttribute('data-brand', 'primer'));
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/primer-dashboard-${locale}-${theme}.png` });
      await page.goto('/pmo');
      await page.getByTestId('page-pmo').waitFor({ timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(1000);
      await page.evaluate(() => document.documentElement.setAttribute('data-brand', 'primer'));
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/primer-pmo-${locale}-${theme}.png` });
      await expect(page.locator('html')).toHaveAttribute('data-brand', 'primer');
    });
  }
}
