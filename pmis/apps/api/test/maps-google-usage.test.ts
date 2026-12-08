/**
 * Migration 9374 (SEC-3453-CAP-IMPROVEMENT): the monthly Google Maps counters live in the database, not in the API process.
 * What it proves: the migration and its mirror are identical; the table is behind forced row-level security and closed to pmis_app, which may only
 * execute the two doors; the counting door counts, stops at a cap with the hard stop, counts nothing when it refuses, raises the alert flag once, reads
 * the cap from the stored setting (inside a rolled-back transaction, so no other suite sees it) and refuses bad arguments; the count is in the table
 * (so a restart forgets nothing); the usage state door needs admin.settings.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9374_maps_google_usage', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9374_maps_google_usage.sql'), 'utf8');
const MONTH = "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')";

describe('Google Maps monthly counters in the database (9374)', () => {
  let db: PgClient;
  beforeAll(async () => {
    db = await superDb();
  }, 300000);
  afterAll(async () => {
    await db.end();
  });

  /** Runs fn in a transaction that is always rolled back, with the stored setting's google section replaced by `google`. */
  const withSetting = async (google: Record<string, unknown>, fn: () => Promise<void>) => {
    await db.query('BEGIN');
    try {
      const cur = (await db.query(`SELECT value FROM settings WHERE key = 'ui.features'`)).rows[0]?.value ?? { sections: {} };
      const next = { ...cur, sections: { ...(cur.sections ?? {}), map: { ...(cur.sections?.map ?? {}), google } } };
      if ((await db.query(`SELECT 1 FROM settings WHERE key = 'ui.features'`)).rowCount) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ui.features'`, [JSON.stringify(next)]);
      else await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('ui.features', $1::jsonb, now())`, [JSON.stringify(next)]);
      await fn();
    } finally {
      await db.query('ROLLBACK');
    }
  };
  const hit = async (f: string) => (await db.query(`SELECT maps_google_usage_hit($1::text) AS j`, [f])).rows[0].j as { allowed: boolean; used: number; cap: number; month: string; alert: boolean };

  it('the migration and its mirror are identical; the table is behind forced row-level security and closed to pmis_app', async () => {
    expect(mig).toBe(mirror);
    expect(mig).not.toMatch(/GRANT [A-Z, ]*\b(INSERT|UPDATE|DELETE|SELECT|ALL)\b[A-Z, ]* ON (TABLE )?(public\.)?maps_google_usage TO pmis_app/i);
    expect(mig).not.toMatch(/CREATE POLICY .* FOR (INSERT|UPDATE|DELETE)/i);
    const c = (await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.maps_google_usage'::regclass`)).rows[0];
    expect(c).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    if ((await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`)).rowCount) {
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        expect((await db.query(`SELECT has_table_privilege('pmis_app', 'public.maps_google_usage', $1) AS r`, [p])).rows[0].r, p).toBe(false);
      }
      for (const f of ['maps_google_usage_hit(text)', 'maps_google_usage_state()']) {
        expect((await db.query(`SELECT has_function_privilege('pmis_app', $1::regprocedure, 'EXECUTE') AS r`, [f])).rows[0].r, f).toBe(true);
        expect((await db.query(`SELECT prosecdef, pg_get_userbyid(proowner) AS o FROM pg_proc WHERE oid = $1::regprocedure`, [f])).rows[0]).toEqual({ prosecdef: true, o: 'pmis_definer' });
      }
    }
  });

  it('counts per month and feature in the table, stops at the cap with the hard stop and counts nothing when it refuses', async () => {
    await withSetting({ cap_tiles: 3, cap_places: 2, alert_percent: 50, hard_stop: true }, async () => {
      await db.query(`DELETE FROM maps_google_usage WHERE month = ${MONTH}`);
      expect(await hit('tiles')).toMatchObject({ allowed: true, used: 1, cap: 3, alert: false });
      expect(await hit('tiles')).toMatchObject({ allowed: true, used: 2, alert: true });
      expect(await hit('tiles')).toMatchObject({ allowed: true, used: 3, alert: false });
      const refused = await hit('tiles');
      expect(refused).toMatchObject({ allowed: false, used: 3, alert: false });
      expect((await db.query(`SELECT used, alerted FROM maps_google_usage WHERE month = ${MONTH} AND feature = 'tiles'`)).rows[0]).toEqual({ used: '3', alerted: true });
      expect(await hit('places')).toMatchObject({ allowed: true, used: 1, cap: 2 });
      expect((await db.query(`SELECT count(*)::int AS n FROM maps_google_usage WHERE month = ${MONTH}`)).rows[0].n).toBe(2);
    });
  });

  it('keeps counting past the cap when the hard stop is off, and a cap of 0 means no cap', async () => {
    await withSetting({ cap_geocoding: 1, hard_stop: false, cap_routes: 0 }, async () => {
      await db.query(`DELETE FROM maps_google_usage WHERE month = ${MONTH}`);
      expect(await hit('geocoding')).toMatchObject({ allowed: true, used: 1 });
      expect(await hit('geocoding')).toMatchObject({ allowed: true, used: 2 });
      for (let i = 0; i < 3; i++) expect(await hit('routes')).toMatchObject({ allowed: true, cap: 0, alert: false });
    });
  });

  it('takes the cap from the stored setting, never from the caller, and uses the API defaults without a stored key', async () => {
    await withSetting({}, async () => {
      expect(await hit('geocoding')).toMatchObject({ cap: 10000 });
      expect(await hit('tiles')).toMatchObject({ cap: 100000 });
    });
    await withSetting({ cap_places: 'many', alert_percent: 500, hard_stop: 'no' }, async () => {
      expect(await hit('places')).toMatchObject({ cap: 10000 });
    });
  });

  it('refuses a bad feature, and has no way to count more than one call', async () => {
    for (const f of ['bogus', '', 'Tiles']) {
      await db.query('BEGIN');
      await expect(db.query(`SELECT maps_google_usage_hit($1::text)`, [f])).rejects.toMatchObject({ code: '22023' });
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    await expect(db.query(`SELECT maps_google_usage_hit('tiles'::text, 5::int)`)).rejects.toMatchObject({ code: '42883' });
    await db.query('ROLLBACK');
  });

  it('the usage state door needs admin.settings', async () => {
    await expect(db.query(`SELECT maps_google_usage_state()`)).rejects.toMatchObject({ code: '42501' });
    expect(mig).toContain("app_actor_is_admin('admin.settings', 'view')");
  });
});
