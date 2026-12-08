import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 4127 (CP-01, with the R-3 register-completeness fields folded in): the Data quality settings door admits the four
 * register checks and the new closed-list key required_register_fields (its default carries the R-3 fields). A writer from before
 * 4127 that omits the key keeps the stored designations instead of failing. The new checks are off in the default setting. The
 * report queries themselves run in the API (read-only, caller regions), as the existing five; this test covers the door.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const set = (body: unknown, reason: string, version: number | null) =>
  db.query('SELECT admin_set_data_quality($1::jsonb, $2, $3::int) AS j', [JSON.stringify(body), reason, version]);
const body = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  checks: ['register_required_empty', 'register_duplicate_number', 'register_dates_out_of_order', 'register_dangling_links'],
  required_site_fields: ['latitude'],
  required_register_fields: ['procurement.supplier_party_id', 'contractors.insurance_expiry'],
  max_rows: 50,
  ...over,
});

describe('data quality register checks (4127)', () => {
  it('defaults carry the R-3 designations and none of the new checks switched on', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_state() AS j')).rows[0].j;
    expect(st.required_register_fields).toContain('procurement.supplier_party_id');
    expect(st.required_register_fields).toContain('invoices.gecol_record_id');
    expect(st.checks).not.toContain('register_required_empty');
    await db.query('ROLLBACK');
  });

  it('saves the new checks and designations, validates both closed lists, and keeps designations for an old writer', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_state() AS j')).rows[0].j;
    const saved = (await set(body(), 'switch on the register checks', st.version)).rows[0].j;
    expect(saved.checks).toEqual(['register_required_empty', 'register_duplicate_number', 'register_dates_out_of_order', 'register_dangling_links']);
    expect(saved.required_register_fields).toEqual(['procurement.supplier_party_id', 'contractors.insurance_expiry']);
    await db.query('SAVEPOINT a');
    await expect(set(body({ checks: ['register_nope'] }), 'bad check', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ required_register_fields: ['sites.latitude'] }), 'bad field', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ required_register_fields: ['procurement.supplier_party_id', 'procurement.supplier_party_id'] }), 'twice', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    // a writer from before 4127 omits required_register_fields: the stored designations survive
    const old = body({ max_rows: 60 }); // a changed value: saving settings identical to the stored ones is refused (wf:invalid_transition)
    delete (old as Record<string, unknown>).required_register_fields;
    const kept = (await set(old, 'old writer save', saved.version)).rows[0].j;
    expect(kept.required_register_fields).toEqual(['procurement.supplier_party_id', 'contractors.insurance_expiry']);
    await db.query('ROLLBACK');
  });

  it('dq_register_link_fields unions the two link catalogues', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const reg = await db.query(`SELECT count(*)::int AS n FROM dq_register_link_fields() WHERE target_register IS NOT NULL`);
    const tbl = await db.query(`SELECT count(*)::int AS n FROM dq_register_link_fields() WHERE target_source IS NOT NULL`);
    expect(reg.rows[0].n).toBeGreaterThan(0);
    expect(tbl.rows[0].n).toBeGreaterThan(0);
    await db.query('ROLLBACK');
  });
});
