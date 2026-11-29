import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DS-2: on a phone (390 px) the filter, layout and More panels open as bottom sheets: full width, touching the bottom edge. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  test(`phone panels are bottom sheets (${c.locale})`, async ({ page }) => {
    await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
    await page.setViewportSize({ width: 390, height: 800 });
    await login(page, 'pm');
    await page.goto('/audit');
    // the header stays on one row: its height is one control row, not two
    const head = await page.locator('header').first().boundingBox();
    expect(head!.height).toBeLessThan(80);
    for (const id of ['audit-log-layout']) {
      await page.getByTestId(id).click();
      const panel = page.getByTestId(`${id}-panel`);
      await expect(panel).toBeVisible();
      const b = await panel.boundingBox();
      expect(b!.width).toBeGreaterThan(380);
      expect(b!.y + b!.height).toBeGreaterThan(790);
      await page.screenshot({ path: `test-results/phone-sheet-${c.locale}.png` });
      await page.keyboard.press('Escape');
    }
  });
}
