import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** G-B14 (migration 4226): the shape of the migration, read from the file (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4226_hlc_declared_link.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4226_hlc_declared_link/migration.sql'), 'utf8');

describe('4226 hlc declared link', () => {
  it('is mirrored and seeded off', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('{"enabled": false, "version": 0}');
  });
  it('guards the settings key, adds no table and widens no grant', () => {
    expect(sql).toContain("WHEN (NEW.key = 'registers.hlc_declared_link') EXECUTE FUNCTION settings_guarded_keys()");
    expect(sql).not.toMatch(/CREATE TABLE/i);
    expect(sql).not.toMatch(/INSERT\s+INTO\s+(permissions|roles)/i);
  });
  it('adds no row trigger on register_records and checks every patch anchor', () => {
    expect(sql).not.toMatch(/CREATE TRIGGER (?!b_settings_hlc_declared)\w+ (BEFORE|AFTER) [A-Z ]+ ON register_records/);
    expect((sql.match(/anchor found % times/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

describe('4226 hlc declared link behaviour', () => {
  let db: PgClient;
  const A = 'aaaaaaaa-0000-4000-8000-00000000000a', B = 'bbbbbbbb-0000-4000-8000-00000000000b', H = '00000000-0000-4000-8000-0000000000c2';
  beforeAll(async () => {
    db = await superDb();
    await db.query('SELECT pg_advisory_lock(770226)');
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.region_ids', '*', true)");
    await db.query('CREATE OR REPLACE FUNCTION public.app_is_seeding() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$');
    await db.query("INSERT INTO regions (id, code, name_en) VALUES (1, 'TRIPOLI', 'Tripoli') ON CONFLICT DO NOTHING");
    await db.query(`WITH w AS (INSERT INTO workflow_definitions (version, status, effective_from, reason, published_at) VALUES (990226, 'published', current_date, 't', now()) RETURNING id)
      INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at) SELECT 'DLZ1', 'DLZ1', 1, w.id, now() FROM w`);
    await db.query(`INSERT INTO register_records (id, entity_id, register_key, site_id, region_id, state, is_current, version_no, data, submitted_at)
      SELECT $1, gen_random_uuid(), 'procurement', s.id, 1, 'approved', true, 1, '{"scope":"HLC","pr_no":"PR-A","pr_date":"2026-01-01","hlc_approval_date":"2026-01-10"}', now() FROM sites s WHERE s.site_code = 'DLZ1'`, [A]);
    await db.query(`INSERT INTO register_records (id, entity_id, register_key, site_id, region_id, state, is_current, version_no, data, submitted_at)
      SELECT $1, gen_random_uuid(), 'procurement', s.id, 1, 'approved', true, 1, '{"scope":"HLC","pr_no":"PR-B","pr_date":"2026-02-01"}', now() FROM sites s WHERE s.site_code = 'DLZ1'`, [B]);
  });
  afterAll(async () => {
    await db.query('ROLLBACK');
    await db.query('SELECT pg_advisory_unlock(770226)');
    await db.end();
  });
  const setCfg = (enabled: boolean) => db.query("UPDATE settings SET value = $1::jsonb WHERE key = 'registers.hlc_declared_link'", [JSON.stringify({ enabled, version: 0 })]);
  const hlc = async (pick: string) => {
    await db.query("DELETE FROM register_records WHERE register_key = 'hlc'");
    await db.query(`INSERT INTO register_records (id, entity_id, register_key, site_id, region_id, state, is_current, version_no, data)
      SELECT $1, gen_random_uuid(), 'hlc', s.id, 1, 'entry', true, 1, jsonb_build_object('procurement_record_id', $2::text) FROM sites s WHERE s.site_code = 'DLZ1'`, [H, pick]);
  };
  const data = async () => (await db.query('SELECT data FROM register_records WHERE id = $1', [H])).rows[0].data as Record<string, unknown>;

  it('throws the pick away while the switch is off, as before', async () => {
    await setCfg(false);
    await hlc(A);
    expect((await data()).procurement_record_id).toBeUndefined();
  });
  it('keeps a pick made at creation, with its PR number, and writes the link', async () => {
    await setCfg(true);
    await hlc(B);
    expect(await data()).toMatchObject({ procurement_record_id: B, pr_no: 'PR-B' });
    expect((await db.query('SELECT count(*)::int AS n FROM hlc_pr_links WHERE hlc_record_id = $1', [H])).rows[0].n).toBe(1);
  });
  it('keeps the pick on the next write and follows a changed pick', async () => {
    await db.query("UPDATE register_records SET data = data || '{\"note\":\"x\"}' WHERE id = $1", [H]);
    expect((await data()).procurement_record_id).toBe(B);
    await db.query('UPDATE register_records SET data = data || jsonb_build_object($2::text, $3::text) WHERE id = $1', [H, 'procurement_record_id', A]);
    expect(await data()).toMatchObject({ procurement_record_id: A, pr_no: 'PR-A', hlc_approval_date: '2026-01-10' });
  });
  it('ignores a pick that is not an approved request of the site', async () => {
    await db.query('UPDATE register_records SET data = data || jsonb_build_object($2::text, $3::text) WHERE id = $1', [H, 'procurement_record_id', 'cccccccc-0000-4000-8000-00000000000c']);
    expect((await data()).procurement_record_id).toBe(A);
  });
});
