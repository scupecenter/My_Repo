import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 8027 (FT-20): the site templates library. Empty and OFF by default; saved through the settings door (reason, If-Match, values checked by the New site rules, audited);
 * the form reads only the enabled templates; a template never carries identity.
 */
let app: NestExpressApplication;
let db: PgClient;
let saved: unknown;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'site.templates'`)).rows[0]?.value;
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770103)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770103)'); });
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'site.templates'`, [JSON.stringify(saved)]);
  await db.end();
  await app.close();
});

type Cfg = { version: number; templates: { id: string; name: string; enabled: boolean; values: Record<string, unknown> }[] };

describe('site templates library', () => {
  it('is empty by default, validates templates, and the form lists only the enabled ones', async () => {
    const admin = await plainAdmin(app, db);
    const cur = (await admin.api.call('get', '/settings/site-templates')).body as Cfg;
    expect(Array.isArray(cur.templates)).toBe(true);
    const put = (templates: unknown[], version: number, reason = 'site templates test') => admin.api.call('put', '/settings/site-templates', { reason, templates }, { 'If-Match': `"${version}"` });
    const ok = { id: 'new-build', name: 'New build', enabled: true, values: { delivery_scenario: 'new_build', scope_tower_erection: 'yes' } };

    expect((await put([ok], cur.version + 5)).status).toBe(412);
    expect((await put([{ ...ok, values: { site_code: 'TR001' } }], cur.version)).status).toBe(422);
    expect((await put([{ ...ok, values: { name: 'Identity is not a template field' } }], cur.version)).status).toBe(422);
    expect((await put([{ ...ok, values: { scope_tower_erection: 'maybe' } }], cur.version)).status).toBe(422);
    expect((await put([{ ...ok, values: {} }], cur.version)).status).toBe(422);
    expect((await put([ok, { ...ok, id: 'other' }], cur.version)).status).toBe(422);
    expect((await put([ok, { ...ok }], cur.version)).status).toBe(422);
    expect((await put([ok], cur.version, 'x')).status).toBe(422);

    const on = await put([ok, { id: 'off-one', name: 'Switched off', enabled: false, values: { delivery_scenario: 'expansion' } }], cur.version);
    expect(on.status).toBe(200);
    expect((on.body as Cfg).templates.length).toBe(2);
    const list = (await admin.api.call('get', '/site-templates')).body as { items: { id: string; values: Record<string, unknown> }[] };
    expect(list.items.map((x) => x.id)).toEqual(['new-build']);
    expect(list.items[0]!.values.delivery_scenario).toBe('new_build');
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'site_templates_update'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    const cleared = await put([], (on.body as Cfg).version);
    expect(cleared.status).toBe(200);
    expect(((await admin.api.call('get', '/site-templates')).body as { items: unknown[] }).items).toEqual([]);
  });

  it('cannot be written around the writer: direct INSERT, UPDATE and DELETE of the key by the application role change nothing', async () => {
    const before = JSON.stringify((await db.query(`SELECT value FROM settings WHERE key = 'site.templates'`)).rows[0]?.value);
    await db.query('SET ROLE pmis_app');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', false)`);
      const outcome = (sql: string) => db.query(sql).then((x) => x.rowCount, (e: { code?: string }) => e.code);
      // with a context row security shows the row and the key guard refuses (42501); without one the row is hidden (0): never a change
      expect([0, '42501']).toContain(await outcome(`UPDATE settings SET value = '{"version": 99, "templates": []}'::jsonb WHERE key = 'site.templates'`));
      expect([0, '42501']).toContain(await outcome(`DELETE FROM settings WHERE key = 'site.templates'`));
      expect(['42501', 0]).toContain(await outcome(`INSERT INTO settings (key, value) VALUES ('site.templates', '{}'::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`));
    } finally {
      await db.query(`SELECT set_config('app.region_ids', '', false)`);
      await db.query('RESET ROLE');
    }
    expect(JSON.stringify((await db.query(`SELECT value FROM settings WHERE key = 'site.templates'`)).rows[0]?.value)).toBe(before);
  });
});
