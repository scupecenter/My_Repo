import { expect, test } from '@playwright/test';
import path from 'node:path';
import { login } from './helpers';

/**
 * AUD-WIDE-VIEW-VISUAL-REVIEW (2026-12-04): the Site Master wide view in EN and AR, light and dark, desktop 1440.
 * Hard checks per look: the table renders and stays LTR (its own rule), the page mirrors to RTL in Arabic, the dark look paints dark,
 * and the page itself never scrolls sideways (the table scrolls inside its own pane). Screenshots land in SHOTS_DIR (default test-results):
 * one at the left edge and one scrolled to the far columns; they are committed under docs/walkthrough/wide-view/ with the review.
 */
const LOOKS = ['en-light', 'en-dark', 'ar-light', 'ar-dark'] as const;
const SHOTS = process.env.SHOTS_DIR ?? 'test-results';

for (const look of LOOKS) {
  const [locale, theme] = look.split('-');
  test(`wide view visual review ${look}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(([l, th]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', th); localStorage.setItem('pmis.settingsPreview', 'off'); }, [locale, theme]);
    await login(page, 'pm');
    await page.goto('/sites?layout=wide');
    const table = page.getByTestId('sites-wide-table');
    await table.waitFor();
    await page.getByTestId('wide-row-S360-001').waitFor();
    await page.waitForTimeout(500);
    await expect(table).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    if (theme === 'dark') await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    else await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
    const sideways = await page.evaluate(() => (document.scrollingElement?.scrollWidth ?? 0) - (document.scrollingElement?.clientWidth ?? 0));
    expect(sideways).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(path.resolve(SHOTS), `wide-view-${look}.png`) });
    // the far columns, after the table's own horizontal scroll
    const scroller = page.getByTestId('sites-wide-scroll');
    await scroller.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(path.resolve(SHOTS), `wide-view-${look}-scrolled.png`) });
  });
}
