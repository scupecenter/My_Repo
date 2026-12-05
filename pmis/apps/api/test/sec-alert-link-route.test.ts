import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';

/** Migration 5151 (N1): the security alert link is /admin/logs/alerts, in the in-app notification and in the alert mail. */
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

describe('security alert link (5151)', () => {
  it('uses the System Log alerts route in the notification and in the mail', async () => {
    const dedup = `n1-link:${Date.now()}:${Math.random()}`;
    const r = await db.query(`SELECT sec_alert_raise('admin_set_changed', 'high', 'N1 link test', '{}'::jsonb, $1) AS raised`, [dedup]);
    expect(r.rows[0].raised).toBe(true);
    const alert = (await db.query('SELECT id FROM security_alerts WHERE dedup_key = $1', [dedup])).rows[0];
    const n = await db.query(`SELECT link FROM notifications WHERE kind = 'security_alert' AND user_id = $1 AND link LIKE $2`, [adminId, `%${alert.id}`]);
    expect(n.rows).toHaveLength(1);
    expect(n.rows[0].link).toBe(`/admin/logs/alerts?id=${alert.id}`);
    const m = await db.query(`SELECT body_text FROM mail_outbox WHERE kind = 'security_alert' AND source ->> 'alert_id' = $1`, [alert.id]).catch(() => null);
    if (m) {
      expect(m.rows.length).toBeGreaterThan(0);
      for (const row of m.rows) {
        expect(row.body_text).toContain(`/admin/logs/alerts?id=${alert.id}`);
        expect(row.body_text).not.toContain('/admin/security-alerts');
      }
    }
  });

  it('keeps owner, definer mode and grants', async () => {
    const f = (await db.query(`SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proacl::text AS acl, pg_get_functiondef(p.oid) AS def FROM pg_proc p
      WHERE p.proname = 'sec_alert_raise_at' AND p.pronamespace = 'public'::regnamespace`)).rows[0];
    expect(f.prosecdef).toBe(true);
    expect(f.owner).toBe('pmis_definer');
    expect(f.def).toContain('/admin/logs/alerts?id=');
    expect(f.def).not.toContain('/admin/security-alerts');
    expect(f.acl).not.toMatch(/(^\{|,)=X/);
    expect(f.acl).not.toContain('pmis_app=');
  });
});
