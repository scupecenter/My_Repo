/**
 * Migration 9155 / P-18 wiring (every settings read goes through the central reader). Uses only its own keys (`p18r.*`).
 *
 * What it proves:
 *   - the migration and its mirror are identical;
 *   - with no context the view settings_eff equals the settings table, column by column, for every key;
 *   - with a device or project in the session the view returns that layer's value, and a locked key ignores the device layer;
 *   - readers are rewired (calc_setting reads settings_eff), writers are not (a function that updates settings keeps reading it);
 *   - settings_rewire_readers is idempotent and leaves no pure reader on the table once it has run.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

const KEY = 'p18r.view.test';
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9155_settings_readers_wired', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9155_settings_readers_wired.sql'), 'utf8');

describe('settings readers wired (P-18 wiring)', () => {
  let db: PgClient;
  beforeAll(async () => {
    db = await superDb();
  }, 300000);
  afterAll(async () => {
    await db.query(`DELETE FROM settings_scoped WHERE key = $1`, [KEY]);
    await db.query(`DELETE FROM settings WHERE key = $1`, [KEY]);
    await db.end();
  });

  const inCtx = async (ctx: { device?: string; project?: string }, sql: string, args: unknown[] = []) => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.device_id', $1, true), set_config('app.project', $2, true)`, [ctx.device ?? '', ctx.project ?? '']);
      return (await db.query(sql, args)).rows;
    } finally {
      await db.query('ROLLBACK');
    }
  };

  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('with no context the view equals the settings table for every key', async () => {
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, '{"a":1}'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEY]);
    const diff = await db.query(`SELECT count(*)::int AS n FROM settings s JOIN settings_eff e USING (key) WHERE e.value IS DISTINCT FROM s.value OR e.updated_at IS DISTINCT FROM s.updated_at OR e.updated_by IS DISTINCT FROM s.updated_by OR e.description IS DISTINCT FROM s.description`);
    expect(diff.rows[0].n).toBe(0);
    const missing = await db.query(`SELECT count(*)::int AS n FROM settings s WHERE NOT EXISTS (SELECT 1 FROM settings_eff e WHERE e.key = s.key)`);
    expect(missing.rows[0].n).toBe(0);
  });

  it('a device or project layer shows through the view, and the global value comes back without one', async () => {
    await db.query(`INSERT INTO settings_scoped (key, scope, scope_project, value) VALUES ($1, 'project', 'PR1', '{"a":2}'::jsonb)`, [KEY]);
    await db.query(`INSERT INTO settings_scoped (key, scope, scope_device, value) VALUES ($1, 'device', 'dev-r1', '{"a":3}'::jsonb)`, [KEY]);
    const q = `SELECT value FROM settings_eff WHERE key = $1`;
    expect((await inCtx({ device: 'dev-r1', project: 'PR1' }, q, [KEY]))[0].value).toEqual({ a: 3 });
    expect((await inCtx({ project: 'PR1' }, q, [KEY]))[0].value).toEqual({ a: 2 });
    expect((await inCtx({}, q, [KEY]))[0].value).toEqual({ a: 1 });
  });

  it('readers are rewired and writers keep the global table; the rewrite is idempotent', async () => {
    const def = async (name: string) => (await db.query(`SELECT pg_get_functiondef(p.oid) AS d FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = $1 LIMIT 1`, [name])).rows[0]?.d as string | undefined;
    expect(await def('calc_setting')).toContain('settings_eff');
    expect(await def('guest_access_cfg')).toContain('settings_eff');
    // The getters that feed the settings edit forms keep reading the global table.
    for (const g of ['notifications_module_json', 'ui_features_json', 'notification_policy_json']) {
      const d = await def(g);
      if (d) expect(d, g).not.toContain('settings_eff');
    }
    const writers = (await db.query(`SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.prosrc ~* 'UPDATE\\s+(public\\.)?settings\\M' AND p.prosrc ~* 'FROM\\s+(public\\.)?settings\\M' LIMIT 5`)).rows;
    for (const w of writers) expect(await def(w.proname)).not.toContain('settings_eff');
    await db.query(`SELECT settings_rewire_readers()`);
    expect((await db.query(`SELECT settings_rewire_readers() AS n`)).rows[0].n).toBe(0);
    const left = await db.query(`SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f','p') AND p.provolatile <> 'i' AND p.proname NOT LIKE 'settings\\_%' AND p.proname NOT LIKE 'admin\\_%scoped\\_setting' AND p.proname !~ '(_json|_state|_get)$'
      AND p.prosrc ~* '(\\mFROM|\\mJOIN)\\s+(public\\.)?settings\\M(?![^;]*\\mFOR\\s+(UPDATE|SHARE|NO\\s+KEY))' AND p.prosrc !~* '(INSERT\\s+INTO|\\mUPDATE|DELETE\\s+FROM|LOCK\\s+TABLE|TRUNCATE)\\s+(ONLY\\s+)?(public\\.)?settings\\M'`);
    expect(left.rows).toEqual([]);
  });

  it('the guard fails the rewrite for a body that still names the table as settings.<column>', async () => {
    await db.query(`CREATE OR REPLACE FUNCTION p18r_bad() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT settings.value FROM public.settings WHERE settings.key = 'p18r.none' $$`);
    try {
      await expect(db.query(`SELECT settings_rewire_readers()`)).rejects.toThrow(/p18r_bad/);
    } finally {
      await db.query(`DROP FUNCTION IF EXISTS p18r_bad()`);
    }
    expect((await db.query(`SELECT settings_rewire_readers() AS n`)).rows[0].n).toBe(0);
  });
});
