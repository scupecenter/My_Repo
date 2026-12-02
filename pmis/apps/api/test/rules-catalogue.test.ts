import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin } from './wf-helpers';

/** U-12 step 1 (0.15.3950, migration 3950): the Rules registry. Read only; System Admin or admin.settings. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('U-12 rules catalogue', () => {
  it('lists every store in one shape and counts per kind', async () => {
    const admin = await plainAdmin(app, db);
    const all = await admin.api.call('get', '/settings/rules-catalogue?limit=500');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(all.body.items.length);
    const kinds = await admin.api.call('get', '/settings/rules-catalogue/kinds');
    expect(kinds.status).toBe(200);
    const sum = (kinds.body.items as { total: number }[]).reduce((n, k) => n + k.total, 0);
    expect(sum).toBe(all.body.total);
    for (const r of all.body.items as { kind: string; ref: string; rule_key: string; enabled: boolean }[]) {
      expect(typeof r.kind).toBe('string');
      expect(typeof r.ref).toBe('string');
      expect(typeof r.rule_key).toBe('string');
      expect(typeof r.enabled).toBe('boolean');
    }
  });

  it('filters by kind and by text, and sees a new alert rule with its fire log', async () => {
    const admin = await plainAdmin(app, db);
    const code = `rc-${Date.now().toString(36)}`;
    const rule = await db.query(
      `INSERT INTO alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, created_by, updated_by)
       VALUES ($1, 'record_idle', '{}'::jsonb, '{"type":"system_admin"}'::jsonb, 'Catalogue probe', 'فحص', 'b', 'ب', $2, $2) RETURNING id`,
      [code, admin.user.id],
    );
    const id = rule.rows[0].id as string;
    await db.query(`INSERT INTO alert_rule_fires (rule_id, period_key, target) VALUES ($1, '2026-W49', 'probe')`, [id]);
    try {
      const one = await admin.api.call('get', `/settings/rules-catalogue?kind=alert_rule&q=${code}`);
      expect(one.status).toBe(200);
      expect(one.body.items).toHaveLength(1);
      expect(one.body.items[0]).toMatchObject({ kind: 'alert_rule', ref: id, rule_key: code, enabled: true, has_fire_log: true, editor_path: '/admin/settings/alerts/rules' });
      expect(one.body.items[0].last_fired_at).not.toBeNull();
      const fires = await admin.api.call('get', `/settings/rules-catalogue/alert_rule/${id}/fires`);
      expect(fires.status).toBe(200);
      expect(fires.body.items[0].detail).toBe('2026-W49 / probe');
      expect((await admin.api.call('get', `/settings/rules-catalogue/scope_flag/${id}/fires`)).status).toBe(422);
      expect((await admin.api.call('get', '/settings/rules-catalogue?kind=nope')).status).toBe(422);
    } finally {
      await db.query('DELETE FROM alert_rules WHERE id = $1', [id]);
    }
  });

  it('refuses a caller without admin.settings, and writes nothing', async () => {
    const reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [6], modules: null });
    expect((await reader.api.call('get', '/settings/rules-catalogue')).status).toBe(403);
    expect((await reader.api.call('get', '/settings/rules-catalogue/kinds')).status).toBe(403);
    const post = await reader.api.call('post', '/settings/rules-catalogue', {});
    expect([403, 404]).toContain(post.status);
  });
});
