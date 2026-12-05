import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 8013 (C3-03): Fill on pick. Empty and OFF by default; saved through the settings door (reason, If-Match, validated, audited); the reader returns only the
 * configured source fields of the picked record and nothing while no row is on.
 */
let app: NestExpressApplication;
let db: PgClient;
let saved: unknown;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'pick.fills'`)).rows[0]?.value;
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770102)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770102)'); });
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'pick.fills'`, [JSON.stringify(saved)]);
  await db.end();
  await app.close();
});

type Cfg = { version: number; rows: unknown[]; registers: { register_key: string; fields: { code: string }[]; links: { field: string; target_register: string }[] }[] };

describe('fill on pick', () => {
  it('is off by default, validates rows, and the reader returns only the configured fields', async () => {
    const admin = await plainAdmin(app, db);
    const cur = (await admin.api.call('get', '/settings/pick-fills')).body as Cfg;
    expect(Array.isArray(cur.rows)).toBe(true);
    const src = cur.registers.find((r) => r.links.length > 0)!;
    const link = src.links[0]!;
    const target = cur.registers.find((r) => r.register_key === link.target_register)!;
    const own = src.fields.find((f) => f.code !== link.field)!.code;
    const from = target.fields[0]!.code;
    const row = { register_key: src.register_key, link_field: link.field, field: own, source_field: from, enabled: true };
    const put = (rows: unknown[], version: number) => admin.api.call('put', '/settings/pick-fills', { reason: 'pick fills test', rows }, { 'If-Match': `"${version}"` });

    expect((await put([row], cur.version + 5)).status).toBe(412);
    expect((await put([{ ...row, link_field: 'no_such_link' }], cur.version)).status).toBe(422);
    expect((await put([{ ...row, field: link.field }], cur.version)).status).toBe(422);
    expect((await put([row, row], cur.version)).status).toBe(422);
    expect((await admin.api.call('put', '/settings/pick-fills', { reason: 'x', rows: [] }, { 'If-Match': `"${cur.version}"` })).status).toBe(422);

    const entity = (await db.query<{ entity_id: string }>(
      `INSERT INTO register_records (entity_id, version_no, register_key, region_id, state, is_current, data, approved_at, current_level)
       VALUES (gen_random_uuid(), 1, $1, 7, 'approved', true, jsonb_build_object($2::text, 'PICK-VALUE', 'other_secret', 'HIDDEN'), now(), 3) RETURNING entity_id`, [target.register_key, from])).rows[0]!.entity_id;
    const read = async () => (await admin.api.call('get', `/registers/${src.register_key}/pick-fill/${link.field}?entity_id=${entity}`)).body as { values: Record<string, unknown>; preview: Record<string, unknown> };

    const off = await put([{ ...row, enabled: false }], cur.version);
    expect(off.status).toBe(200);
    expect((await read()).values).toEqual({});
    const on = await put([row], off.body.version);
    expect(on.status).toBe(200);
    expect((await read()).values).toEqual({ [own]: 'PICK-VALUE' });
    expect(JSON.stringify(await read())).not.toContain('HIDDEN');
    // F11: the derived preview is an object (empty when no derive rule reads this link from the picked register)
    expect(typeof (await read()).preview).toBe('object');
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action IN ('pick_fills_update', 'pick_fill_read')`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(2);
    expect((await admin.api.call('get', `/registers/${src.register_key}/pick-fill/${link.field}?entity_id=not-a-uuid`)).status).toBe(422);
    await db.query(`DELETE FROM register_records WHERE entity_id = $1`, [entity]);
  });

  it('cannot be written around the writer: direct INSERT, UPDATE and DELETE of the key by the application role change nothing', async () => {
    const before = JSON.stringify((await db.query(`SELECT value FROM settings WHERE key = 'pick.fills'`)).rows[0]?.value);
    await db.query('SET ROLE pmis_app');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', false)`);
      const outcome = (sql: string) => db.query(sql).then((x) => x.rowCount, (e: { code?: string }) => e.code);
      // with a context row security shows the row and the key guard refuses (42501); without one the row is hidden (0): never a change
      expect([0, '42501']).toContain(await outcome(`UPDATE settings SET value = '{"version": 99, "rows": []}'::jsonb WHERE key = 'pick.fills'`));
      expect([0, '42501']).toContain(await outcome(`DELETE FROM settings WHERE key = 'pick.fills'`));
      expect(['42501', 0]).toContain(await outcome(`INSERT INTO settings (key, value) VALUES ('pick.fills', '{}'::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`));
    } finally {
      await db.query(`SELECT set_config('app.region_ids', '', false)`);
      await db.query('RESET ROLE');
    }
    expect(JSON.stringify((await db.query(`SELECT value FROM settings WHERE key = 'pick.fills'`)).rows[0]?.value)).toBe(before);
  });
});
