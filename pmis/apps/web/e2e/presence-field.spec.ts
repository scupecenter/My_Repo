import { expect, test } from '@playwright/test';
import { login } from './helpers';

// 0.15.1381 (Who is working, the field-level phase; spec docs/plans/specs/who-is-working.md): the ping carries the field the
// editor is on, and the register roster hover card shows it. A register grid cell edit pings with the field; a drawer edit
// stays whole-record. The colleague is faked at the network edge like the roster spec. EN/light and AR/dark (RTL).
for (const c of [{ locale: 'en', theme: 'light', suffix: 'en', editing: 'Editing' }, { locale: 'ar', theme: 'dark', suffix: 'ar', editing: 'يحرّر' }] as const) {
  test.describe(`presence field (${c.suffix})`, () => {
    test.use({ viewport: { width: 1440, height: 1400 } });

    test('the hover card shows the field the colleague is on', async ({ page }) => {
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
        await fetch('/api/v1/__mock/presence-seed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'record', entity_id: rid, name: 'Demo User 02', register: 'procurement', record_label: 'PR-E2E-0001', field: 'order_status' }) });
      }, id);
      await page.goto('/registers/procurement');
      await page.getByTestId('presence-avatar-__other').hover();
      const line = page.getByTestId('presence-card-field-__other');
      await expect(line).toBeVisible();
      await expect(line).toContainText(c.editing);
      await expect(line).toContainText(c.locale === 'ar' ? 'حالة الطلب' : 'Order Status');
    });

    test('a grid cell edit pings the field', async ({ page }) => {
      await page.addInitScript(([l, t]) => { localStorage.setItem('pmis.locale', l); localStorage.setItem('pmis.theme', t); }, [c.locale, c.theme]);
      await login(page, 'pm');
      await page.goto('/registers/procurement?view=grid');
      const entry = page.locator('tr[data-testid^="reg-grid-row-"][data-state="entry"]');
      await expect(entry).toHaveCount(1);
      await entry.locator('td[data-col="f:pr_no"]').dispatchEvent('click');
      await expect.poll(async () => page.evaluate(() => {
        const rows = JSON.parse(localStorage.getItem('pmis.mock.presence') ?? '[]') as { field?: string | null }[];
        return rows[0]?.field ?? null;
      })).toBe('pr_no');
    });
  });
}
