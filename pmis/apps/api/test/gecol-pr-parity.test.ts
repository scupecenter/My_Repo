import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** G-B11/12/13 (migration 4224): the shape of the migration, read from the file (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4224_gecol_pr_parity.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4224_gecol_pr_parity/migration.sql'), 'utf8');

describe('4224 gecol pr parity', () => {
  it('never edits refused_scopes (the master import reads it) and patches the manual-entry check in place', () => {
    expect(sql).not.toMatch(/'\{refused_scopes\}'/);
    expect(sql).toContain('manual_scopes');
    expect(sql).toContain('expected one refused_scopes anchor');
  });
  it('is mirrored and seeded off', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('{"enabled": false, "guard_approval": false, "version": 0}');
  });
  it('guards the settings key and keeps the door table closed', () => {
    expect(sql).toContain("WHEN (NEW.key = 'registers.gecol_parity') EXECUTE FUNCTION settings_guarded_keys()");
    expect(sql).toContain('ALTER TABLE gecol_pr_links OWNER TO pmis_definer');
    expect(sql).toContain('REVOKE ALL ON gecol_pr_links FROM pmis_app');
    expect(readFileSync(join(__dirname, '../../../db/sql/app_grants.sql'), 'utf8')).toContain('REVOKE ALL ON gecol_pr_links FROM pmis_app');
    expect(sql).toContain('GRANT SELECT, UPDATE ON gecol_pr_links TO pmis_reset_owner');
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*gecol_pr_links/);
  });
  it('adds no row trigger on register_records and checks every patch anchor', () => {
    expect(sql).not.toMatch(/CREATE TRIGGER (?!b_settings_gecol|a_reg_backstop|b_reg_hlc_link_pr|hlc_pr_links_new_version)\w+ (BEFORE|AFTER) [A-Z ]+ ON register_records/);
    expect((sql.match(/expected one (anchor|hlc_pr_links row)/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
  it('points the derive rules at the link with a site fallback, only when untouched', () => {
    expect(sql).toContain("'link_field', 'procurement_record_id', 'site_fallback', true");
    expect(sql).toContain("(r ->> 'site_fallback') = 'false'");
  });
  it('widens no grant beyond the functions of the PR', () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+(permissions|roles)/i);
  });
});

/** Behaviour on the real database functions, inside one transaction that is rolled back. */
describe('4224 gecol pr parity behaviour', () => {
  let db: PgClient;
  beforeAll(async () => {
    db = await superDb();
    await db.query('SELECT pg_advisory_lock(770224)');
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.region_ids', '*', true)");
    await db.query('CREATE OR REPLACE FUNCTION public.app_is_seeding() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$');
    await db.query("INSERT INTO regions (id, code, name_en) VALUES (1, 'TRIPOLI', 'Tripoli') ON CONFLICT DO NOTHING");
    await db.query(`WITH w AS (INSERT INTO workflow_definitions (version, status, effective_from, reason, published_at) VALUES (990224, 'published', current_date, 't', now()) RETURNING id)
      INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at) SELECT 'GPZ1', 'GPZ1', 1, w.id, now() FROM w`);
    await db.query(`INSERT INTO register_records (id, entity_id, register_key, site_id, region_id, state, is_current, version_no, data)
      SELECT gen_random_uuid(), gen_random_uuid(), 'procurement', s.id, 1, 'approved', true, 1, '{"scope":"GECOL","pr_no":"PR-1","pr_date":"2026-01-01"}' FROM sites s WHERE s.site_code = 'GPZ1'`);
    await db.query(`INSERT INTO register_records (id, entity_id, register_key, site_id, region_id, state, is_current, version_no, data, submitted_at)
      SELECT gen_random_uuid(), gen_random_uuid(), 'procurement', s.id, 1, 'entry', true, 1, '{"scope":"GECOL","pr_no":"PR-2","pr_date":"2026-02-01"}', now() FROM sites s WHERE s.site_code = 'GPZ1'`);
  });
  afterAll(async () => {
    await db.query('ROLLBACK');
    await db.query('SELECT pg_advisory_unlock(770224)');
    await db.end();
  });
  const setCfg = (c: object) => db.query("UPDATE settings SET value = $1::jsonb WHERE key = 'registers.gecol_parity'", [JSON.stringify(c)]);
  const gecol = async () => {
    await db.query("DELETE FROM register_records WHERE register_key = 'gecol'");
    await db.query(`INSERT INTO register_records (id, entity_id, register_key, site_id, region_id, state, is_current, version_no, data)
      SELECT gen_random_uuid(), gen_random_uuid(), 'gecol', s.id, 1, 'entry', true, 1, '{"pr_no":"manual"}' FROM sites s WHERE s.site_code = 'GPZ1'`);
    return (await db.query("SELECT id, data FROM register_records WHERE register_key = 'gecol'")).rows[0] as { id: string; data: Record<string, unknown> };
  };

  it('changes nothing while the switch is off', async () => {
    await setCfg({ enabled: false, guard_approval: false, version: 0 });
    expect((await gecol()).data).toEqual({ pr_no: 'manual' });
  });
  it('derives the PR numbers of the approved requests and leaves the record unlinked until all are approved', async () => {
    await setCfg({ enabled: true, guard_approval: true, version: 0 });
    const r = await gecol();
    expect(r.data.pr_no).toBe('PR-1');
    expect(r.data.procurement_record_id).toBeUndefined();
  });
  it('refuses approval until every required request is approved, then lets it through', async () => {
    const r = await gecol();
    await expect(db.query('SAVEPOINT g').then(() => db.query('SELECT gecol_pr_guard(r) FROM register_records r WHERE r.id = $1', [r.id]))).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT g');
    await db.query("UPDATE register_records SET state = 'approved' WHERE register_key = 'procurement' AND data ->> 'pr_no' = 'PR-2'");
    await db.query('SELECT gecol_pr_guard(r) FROM register_records r WHERE r.id = $1', [r.id]);
  });
  it('lifts the GECOL refusal for manual entry only: the import routing key stays, the import still routes a GECOL row to GECOL with the switch on', async () => {
    const proc = JSON.stringify([{ site_code: 'S1', data: { scope: 'GECOL', pr_no: 'P1' } }]);
    const route = async () => (await db.query(`SELECT mina_route_gecol($1::jsonb, '[]'::jsonb, 'PR-PO', 'GECOL') ->> 'routed' AS n`, [proc])).rows[0].n;
    const refusal = async () => { await db.query('SAVEPOINT m'); try { await db.query(`SELECT reg_clean_data_base('procurement', '{"scope":"GECOL"}'::jsonb)`); return 'accepted'; } catch { await db.query('ROLLBACK TO SAVEPOINT m'); return 'refused'; } };
    expect(await refusal()).toBe('refused');
    expect(await route()).toBe('1');
    await db.query(`UPDATE register_definitions SET rules = rules || '{"manual_scopes": {"GECOL": true}}'::jsonb WHERE register_key = 'procurement'`);   // what admin_save_gecol_parity writes when on
    expect(await refusal()).toBe('accepted');
    expect(await route()).toBe('1');
    expect((await db.query(`SELECT rules -> 'refused_scopes' ->> 'GECOL' AS g FROM register_definitions WHERE register_key = 'procurement'`)).rows[0].g).toBe('gecol');
  });
  it('points the grid power derive rules at the link with a site fallback', async () => {
    const q = await db.query(`SELECT r ->> 'link_field' AS lf, r ->> 'site_fallback' AS sf FROM settings, jsonb_array_elements(value -> 'rules') r WHERE key = 'derive.rules' AND r ->> 'key' LIKE 'gecol%'`);
    expect(q.rows.length).toBe(2);
    for (const x of q.rows) expect(x).toEqual({ lf: 'procurement_record_id', sf: 'true' });
  });
});
