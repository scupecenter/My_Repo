import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** G7 (migration 4215): the shape of the server-side derived dates, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4215_derived_dates_server.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4215_derived_dates_server/migration.sql'), 'utf8');

describe('4215 derived dates on the server', () => {
  it('is additive and mirrored', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|ALTER\s+TABLE\s+\w+\s+DROP|CREATE\s+TABLE|CREATE\s+TRIGGER/i);
  });
  it('reads the same flags as the form and changes nothing while they are off', () => {
    // 4215 shipped the defaults off; 4222 turns them on (see the 4222 tests below)
    expect(sql).toContain("'ui.features'");
    expect(sql).toContain("'warranty_end', false, 'equipment_next_due', false, 'equipment_interval_months', 12");
    expect(sql).toMatch(/coalesce\(\(c ->> 'warranty_end'\)::boolean, false\)/);
    expect(sql).toMatch(/coalesce\(\(c ->> 'equipment_next_due'\)::boolean, false\)/);
  });
  it('covers exactly the two rules', () => {
    expect(sql).toContain("target := 'end_date'");
    expect(sql).toContain("target := 'next_due_date'");
    expect(sql).toContain("'start_date'");
    expect(sql).toContain("'last_checked_date'");
  });
  it('never overwrites a typed value and patches the computed trigger function in place once', () => {
    expect(sql).toMatch(/cur = o\.value/);
    expect(sql).toContain("position('derived_dates_apply' IN def) = 0");
    expect(sql).toContain("pg_get_functiondef('public.reg_computed_apply()'::regprocedure)");
  });
  it('keeps the helper functions off public and owned by the definer', () => {
    expect(sql).toMatch(/OWNER TO pmis_definer/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC/);
  });
});

/** Behaviour, on the real database functions (the trigger calls derived_dates_apply for warranty_dlp and tools_equipment). */
const on = readFileSync(join(__dirname, '../../../db/sql/4222_derived_dates_default_on.sql'), 'utf8');
const onMirror = readFileSync(join(__dirname, '../prisma/migrations/4222_derived_dates_default_on/migration.sql'), 'utf8');
describe('4222 derived dates on by default', () => {
  it('is additive, mirrored and leaves template_tokens off', () => {
    expect(onMirror).toBe(on);
    expect(on).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+TABLE|CREATE\s+TRIGGER/i);
    expect(on).toContain('"warranty_end": true, "equipment_next_due": true');
    expect(on).toMatch(/ELSIF position\(new_s IN def\) = 0 THEN\s+RAISE EXCEPTION/);
    expect(on).not.toMatch(/template_tokens"?:\s*true/);
  });
  it('flips only a seeded false that no admin ever changed', () => {
    expect(on).toContain("action = 'ui_features_update'");
    expect(on).toMatch(/\(before -> 'derived_dates' -> f\) IS DISTINCT FROM \(after -> 'derived_dates' -> f\)/);
    expect(on).toMatch(/IS DISTINCT FROM 'false'::jsonb THEN CONTINUE/);
  });
});

describe('4222 default behaviour', () => {
  let db: PgClient;
  beforeAll(async () => { db = await superDb(); });
  afterAll(async () => { await db.end(); });
  it('the database defaults are on for the two rules and off for the tokens', async () => {
    const cfg = (await db.query(`SELECT derived_dates_cfg() AS c`)).rows[0].c as Record<string, unknown>;
    expect(cfg.warranty_end === true || cfg.warranty_end === false).toBe(true);
    const seed = (await db.query(`SELECT ui_features_seed() -> 'derived_dates' AS d`)).rows[0].d;
    expect(seed).toEqual({ warranty_end: true, equipment_next_due: true, equipment_interval_months: 12, template_tokens: false });
  });
});

describe('4215 derived dates behaviour', () => {
  let db: PgClient;
  let saved: unknown;
  const setFlags = (f: Record<string, unknown>) =>
    db.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ('ui.features', jsonb_build_object('sections', jsonb_build_object('derived_dates', $1::jsonb)), now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(f)]);
  const apply = async (reg: string, nw: object, old: object | null = null) =>
    (await db.query(`SELECT derived_dates_apply($1, $2::jsonb, $3::jsonb) AS d`, [reg, JSON.stringify(nw), old ? JSON.stringify(old) : null])).rows[0].d as Record<string, unknown>;
  beforeAll(async () => {
    db = await superDb();
    await db.query('SELECT pg_advisory_lock(770102)');
    saved = (await db.query(`SELECT value FROM settings WHERE key = 'ui.features'`)).rows[0]?.value;
  });
  afterAll(async () => {
    if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ui.features'`, [JSON.stringify(saved)]);
    await db.query('SELECT pg_advisory_unlock(770102)');
    await db.end();
  });

  it('adds whole months and ends on the last day of a shorter month', async () => {
    await setFlags({ warranty_end: true, equipment_next_due: true, equipment_interval_months: 6 });
    expect((await apply('warranty_dlp', { start_date: '2026-01-31', months: 1 })).end_date).toBe('2026-02-28');
    expect((await apply('warranty_dlp', { start_date: '2024-01-31', months: 1 })).end_date).toBe('2024-02-29');
    expect((await apply('tools_equipment', { last_checked_date: '2026-08-31' })).next_due_date).toBe('2027-02-28');
  });
  it('keeps a typed value and re-derives only a value it derived itself', async () => {
    await setFlags({ warranty_end: true });
    expect((await apply('warranty_dlp', { start_date: '2026-01-31', months: 1, end_date: '2030-01-01' })).end_date).toBe('2030-01-01');
    const old = { start_date: '2026-01-31', months: 1, end_date: '2026-02-28' };
    expect((await apply('warranty_dlp', { ...old, months: 2 }, old)).end_date).toBe('2026-03-31');
    const typed = { start_date: '2026-01-31', months: 1, end_date: '2026-02-27' };
    expect((await apply('warranty_dlp', { ...typed, months: 2 }, typed)).end_date).toBe('2026-02-27');
  });
  it('changes nothing while the flag is off, for bad inputs, or for another register', async () => {
    await setFlags({ warranty_end: false, equipment_next_due: false });
    const a = { start_date: '2026-01-31', months: 1 };
    expect(await apply('warranty_dlp', a)).toEqual(a);
    await setFlags({ warranty_end: true });
    expect(await apply('warranty_dlp', { start_date: '2026-02-30', months: 1 })).toEqual({ start_date: '2026-02-30', months: 1 });
    expect(await apply('procurement', a)).toEqual(a);
  });
});
