import { test } from '@playwright/test';
import path from 'node:path';
import { login } from './helpers';

// Screen tour on the built-in demo data (no API, no database). Run with: SHOTS_TOUR=1 npx playwright test e2e/screens-tour.spec.ts
// Images go to SHOTS_DIR (default test-results/screens-tour).
test.skip(!process.env.SHOTS_TOUR, 'the screen tour is generated on demand');
const OUT = path.resolve(process.env.SHOTS_DIR ?? 'test-results/screens-tour');

for (const [locale, theme] of [['en', 'light'], ['en', 'dark'], ['ar', 'light'], ['ar', 'dark']] as const)
for (const [width, size] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`screen tour ${locale} ${theme} ${width}`, async ({ page }) => {
    const name = `${locale}-${theme}-${width}`;
    await page.setViewportSize(size);
    await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); localStorage.setItem('pmis.settingsPreview', 'off'); }, [locale, theme]);
    await login(page, 'pm');
    await page.getByTestId('my-work-count-do_now').waitFor();
    const shot = async (n: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}/${name}-${n}.png`, fullPage: false }); };
    await shot('01-home');
    await page.goto('/dashboard'); await page.getByTestId('page-dashboard').waitFor(); await shot('02-dashboard');
    await page.goto('/sites'); await page.getByTestId('site-row-BG105').waitFor(); await shot('03-sites-list');
    await page.getByTestId('site-row-BG105').click(); await page.locator('[data-task]').first().waitFor(); await shot('04-site-master');
    await page.goto('/registers/procurement'); await page.waitForLoadState('networkidle'); await shot('05-register-issues');
    await page.goto('/admin/settings'); await shot('06-settings');
    await page.goto('/dashboard'); await page.getByTestId('page-dashboard').waitFor();
    await page.keyboard.press('Control+k'); await shot('07-command-bar');
    await page.keyboard.press('Escape');
    await page.goto('/sites'); await page.getByTestId('site-row-BG105').click(); await page.locator('[data-task]').first().waitFor();
    for (const tab of ['documents', 'snags']) { await page.getByTestId(`site-section-${tab}`).click(); await shot(`08-site-tab-${tab}`); }
  });
}
