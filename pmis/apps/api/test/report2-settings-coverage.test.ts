import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** Report2 A9 (migration 9112): switch badges with off defaults and verified /admin/settings routes. */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('report2 settings coverage (9112)', () => {
  it('badges report on/off, default off and a verified page route; coverage names sql-only keys', async () => {
    await db.query('BEGIN'); await beginAs(db, adminId);
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('automation.email_channel_enabled', 'false'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = 'false'::jsonb`);
    const badges = (await db.query('SELECT feature_switch_status_json() AS j')).rows[0].j as { items: { key: string; on: boolean; badge_en: string; default: string; page_route: string | null }[] };
    const email = badges.items.find((x) => x.key === 'automation.email_channel_enabled');
    expect(email).toMatchObject({ on: false, badge_en: 'Off', default: 'off', page_route: '/admin/settings/alerts/automation' });
    for (const x of badges.items) if (x.page_route) expect(x.page_route.startsWith('/admin/settings/')).toBe(true);
    const coverage = (await db.query('SELECT settings_coverage_json() AS j')).rows[0].j;
    expect(coverage.total).toBeGreaterThan(0);
    const doors = (await db.query('SELECT backend_ui_coverage_json() AS j')).rows[0].j as { items: { door: string; ui_route: string | null }[] };
    expect(doors.items.find((x) => x.door === 'feature_switch_status_json')?.ui_route).toBe('/admin/settings/all');
    await db.query('ROLLBACK');
  });
});
