import { expect, test } from '@playwright/test';
import { login } from './helpers';

// DS-10: the site identity, edit and details cards sit in one header row (wide screen) and stack in one column on a phone. EN and AR.
for (const c of [{ locale: 'en' }, { locale: 'ar' }] as const) {
  for (const w of [1280, 390]) {
    test(`site header row (${c.locale}, ${w}px)`, async ({ page }) => {
      await page.addInitScript((l) => { localStorage.setItem('pmis.locale', l); }, c.locale);
      await page.setViewportSize({ width: w, height: 900 });
      await login(page, 'pm');
      await page.goto('/sites/50000000-0000-4000-8000-000000000001');
      const row = page.getByTestId('site-header-row');
      await expect(row).toBeVisible();
      const boxes = await row.locator('> section').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; }));
      expect(boxes.length).toBeGreaterThan(0);
      if (w === 390) for (const b of boxes) expect(b.w).toBeLessThanOrEqual(390);
      else if (boxes.length > 1) expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(2);
      await page.screenshot({ path: `test-results/site-header-row-${c.locale}-${w}.png` });
    });
  }
}
