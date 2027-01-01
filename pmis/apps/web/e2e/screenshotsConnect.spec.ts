import { expect, test } from '@playwright/test';
import path from 'node:path';
import { login } from './helpers';

// Run with: SHOTS=1 npx playwright test e2e/screenshotsConnect.spec.ts
// Connect/mobile presentation proof: Arabic/English, light/dark, phone and desktop widths.
// The density/identity settings are the reader's own; the shots pin the default identity so a
// presentation change is visible as a diff, and touch widths must keep the larger targets.
const OUT = process.env.SHOTS_OUT ?? path.resolve('../../design/screens/connect');
test.skip(!process.env.SHOTS, 'screenshots are generated on demand');

for (const locale of ['en', 'ar'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const view of [
      { name: 'mobile', width: 390, height: 844 },
      { name: 'desktop', width: 1440, height: 900 },
    ] as const) {
      test(`connect ${locale} ${theme} ${view.name}`, async ({ page }) => {
        await page.setViewportSize({ width: view.width, height: view.height });
        await page.addInitScript(([l, t]) => { localStorage.setItem('workspace.locale', l); localStorage.setItem('workspace.theme', t); }, [locale, theme]);
        await login(page, 'pm');
        await page.goto('/connect/chat');
        await page.getByTestId('page-connect').waitFor({ timeout: 15000 });
        await page.waitForTimeout(800);
        await page.screenshot({ path: `${OUT}/connect-${locale}-${theme}-${view.name}.png` });
        await expect(page.getByTestId('page-connect')).toBeVisible();
      });
    }
  }
}
