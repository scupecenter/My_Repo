import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 0476 (D3): the Data quality report settings. admin_set_data_quality is the only writer (admin.settings edit for all regions, a reason,
 * If-Match, closed lists, one audit row); data_quality_state reads. The report itself is a read-only API query (no function, nothing written).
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
const body = (over: Record<string, unknown> = {}) => ({ enabled: true, checks: ['site_required_empty', 'missing_photos'], required_site_fields: ['latitude', 'address'], max_rows: 50, ...over });

describe('data quality settings (0476)', () => {
  it('reads the defaults, saves a valid change with one audit row, and refuses a stale version, an unknown check and an unknown field', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_quality_state() AS j')).rows[0].j;
    expect(st.enabled).toBe(true);
    expect(st.checks).toContain('orphan_ids');
    expect(st.can_edit).toBe(true);
    const saved = (await set(body(), 'narrow the checks', st.version)).rows[0].j;
    expect(saved.checks).toEqual(['site_required_empty', 'missing_photos']);
    expect(saved.max_rows).toBe(50);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'data_quality_update' AND entity_id = 'data_quality.report'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    await db.query('SAVEPOINT a');
    await expect(set(body({ max_rows: 60 }), 'stale', st.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ checks: ['not_a_check'] }), 'bad check', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ required_site_fields: ['password'] }), 'bad field', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set({ ...body(), extra: 1 }, 'unknown key', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK');
  });

  it('GR-11: stores the stale days, a data owner and a stage rule, refuses an unknown register or field and a bad stage, keeps them when a save leaves them out', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const f = (await db.query(`SELECT register_key, code FROM register_fields WHERE is_active ORDER BY register_key, code LIMIT 1`)).rows[0];
    const st = (await db.query('SELECT data_quality_state() AS j')).rows[0].j;
    expect(st.stale_days).toBe(90);
    expect(st.register_owners).toEqual({});
    expect(st.stage_rules).toEqual([]);
    const rule = { register_key: f.register_key, field_code: f.code, stage: 'approved' };
    const saved = (await set(body({ stale_days: 30, register_owners: { [f.register_key]: 'Data office' }, stage_rules: [rule] }), 'governance', st.version)).rows[0].j;
    expect(saved.stale_days).toBe(30);
    expect(saved.register_owners[f.register_key]).toBe('Data office');
    expect(saved.stage_rules).toEqual([rule]);
    await db.query('SAVEPOINT a');
    await expect(set(body({ stage_rules: [{ ...rule, stage: 'done' }] }), 'bad stage', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ stage_rules: [{ ...rule, field_code: 'no_such_field' }] }), 'bad field', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ register_owners: { no_such_register: 'x' } }), 'bad owner', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(body({ stale_days: 99999 }), 'bad days', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});
