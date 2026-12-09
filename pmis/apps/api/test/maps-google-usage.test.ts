/**
 * Migration 9446: the monthly Google Maps counters live in the database, not in the API process.
 * What it proves: the migration and its mirror are identical; the table is behind forced row-level security and closed to pmis_app, which may only
 * execute the two doors; the counting door counts, stops at a cap with the hard stop, counts nothing when it refuses, raises the alert flag once and
 * refuses bad arguments; the count is in the table (so a restart forgets nothing); both doors need a signed-in actor.
 * Note: 9446's doors take the cap, the hard stop and the alert percent from the caller (the API reads the stored setting); an earlier design
 * (9374, dropped) read them inside the door behind admin.settings.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9446_maps_google_usage', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9446_maps_google_usage.sql'), 'utf8');
const MONTH = "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')";

describe('Google Maps monthly counters in the database (9446)', () => {
  let db: PgClient;
  beforeAll(async () => {
    db = await superDb();
  }, 300000);
  afterAll(async () => {
    await db.end();
  });

  const add = async (f: string, cap: number, hardStop: boolean, alertPct = 50) =>
    (await db.query(`SELECT maps_google_usage_add(${MONTH}, $1::text, 1::int, $2::bigint, $3::boolean, $4::int) AS j`, [f, cap, hardStop, alertPct])).rows[0].j as { allowed: boolean; used: number; alert_now: boolean };
  const get = async () => (await db.query(`SELECT maps_google_usage_get(${MONTH}) AS j`)).rows[0].j as Record<string, number>;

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
      for (const f of ['maps_google_usage_add(text,text,integer,bigint,boolean,integer)', 'maps_google_usage_get(text)']) {
        expect((await db.query(`SELECT has_function_privilege('pmis_app', $1::regprocedure, 'EXECUTE') AS r`, [f])).rows[0].r, f).toBe(true);
        expect((await db.query(`SELECT prosecdef, pg_get_userbyid(proowner) AS o FROM pg_proc WHERE oid = $1::regprocedure`, [f])).rows[0]).toEqual({ prosecdef: true, o: 'pmis_definer' });
      }
    }
  });

  it('counts per month and feature in the table, stops at the cap with the hard stop and counts nothing when it refuses', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`DELETE FROM maps_google_usage WHERE month = ${MONTH}`);
      expect(await add('tiles', 3, true)).toMatchObject({ allowed: true, used: 1, alert_now: false });
      expect(await add('tiles', 3, true)).toMatchObject({ allowed: true, used: 2, alert_now: true });
      expect(await add('tiles', 3, true)).toMatchObject({ allowed: true, used: 3, alert_now: false });
      expect(await add('tiles', 3, true)).toMatchObject({ allowed: false, used: 3, alert_now: false });
      expect((await db.query(`SELECT used, alerted FROM maps_google_usage WHERE month = ${MONTH} AND feature = 'tiles'`)).rows[0]).toEqual({ used: '3', alerted: true });
      expect(await add('places', 2, true)).toMatchObject({ allowed: true, used: 1 });
      expect((await db.query(`SELECT count(*)::int AS n FROM maps_google_usage WHERE month = ${MONTH}`)).rows[0].n).toBe(2);
      expect(await get()).toEqual({ tiles: 3, places: 1 });
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('keeps counting past the cap when the hard stop is off, and a cap of 0 means no cap', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`DELETE FROM maps_google_usage WHERE month = ${MONTH}`);
      expect(await add('geocoding', 1, false)).toMatchObject({ allowed: true, used: 1 });
      expect(await add('geocoding', 1, false)).toMatchObject({ allowed: true, used: 2 });
      for (let i = 1; i <= 3; i++) expect(await add('routes', 0, false)).toMatchObject({ allowed: true, used: i, alert_now: false });
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('refuses a bad feature or a bad month, and has no way to count more than a thousand calls at once', async () => {
    for (const f of ['bogus', '', 'Tiles']) {
      await db.query('BEGIN');
      await expect(db.query(`SELECT maps_google_usage_add(${MONTH}, $1::text, 1::int, 0::bigint, false, 50)`, [f])).rejects.toMatchObject({ code: '22023' });
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    await expect(db.query(`SELECT maps_google_usage_add('2026-13', 'tiles', 1, 0, false, 50)`)).rejects.toMatchObject({ code: '22023' });
    await expect(db.query(`SELECT maps_google_usage_add(${MONTH}, 'tiles', 1001, 0, false, 50)`)).rejects.toMatchObject({ code: '22023' });
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await expect(db.query(`SELECT maps_google_usage_add('tiles'::text, 5::int)`)).rejects.toMatchObject({ code: '42883' });
    await db.query('ROLLBACK');
  });

  it('both doors need a signed-in actor', async () => {
    await expect(db.query(`SELECT maps_google_usage_get(${MONTH})`)).rejects.toMatchObject({ code: '42501' });
    await expect(db.query(`SELECT maps_google_usage_add(${MONTH}, 'tiles', 1, 0, false, 50)`)).rejects.toMatchObject({ code: '42501' });
    expect(mig).toContain('app_actor()');
  });
});
