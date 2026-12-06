import { expect, test } from '@playwright/test';
import { login } from './helpers';

// 0.15.1372 (Who is working b2): the avatar stack of a register's editors, its hover card, and Go to location, EN/light and AR/dark
// (RTL). The colleague is faked at the network edge like the editing notice; the roster rules are covered by the api and component tests.
for (const c of [{ locale: 'en', theme: 'light', suffix: 'en' }, { locale: 'ar', theme: 'dark', suffix: 'ar' }] as const) {
  test(`who is working roster (${c.suffix})`, async ({ page }) => {
    await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
    await login(page, 'pm');
    await page.goto('/registers/procurement');
    await expect(page.getByTestId('saved-views')).toBeVisible();
    const id = await page.evaluate(async () => {
      const r = await fetch('/api/v1/registers/procurement/records?limit=1');
      const j = (await r.json()) as { items: { id: string }[] };
      return j.items[0]!.id;
    });
    await page.evaluate(async (rid) => {
      await fetch('/api/v1/__mock/presence-seed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'record', entity_id: rid, name: 'Demo User 02', register: 'procurement', record_label: 'PR-E2E-0001', away: true }) });
    }, id);
    await page.goto('/registers/procurement');
    const av = page.getByTestId('presence-avatar-__other');
    await expect(av).toBeVisible();
    await av.hover();
    const card = page.getByTestId('presence-card-__other');
    await expect(card).toContainText('Demo User 02');
    await expect(card).toContainText('PR-E2E-0001');
    await page.screenshot({ path: `test-results/pres-roster-1-card-${c.suffix}.png`, fullPage: false });
    await av.click();
    await expect(page.getByTestId('reg-editing-notice')).toBeVisible();
    await expect(page.getByTestId('reg-editing-notice-away-__other')).toBeVisible();
    await page.screenshot({ path: `test-results/pres-roster-2-drawer-${c.suffix}.png` });
  });
}
