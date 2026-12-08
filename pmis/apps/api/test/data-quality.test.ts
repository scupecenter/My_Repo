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

/** Runs one statement in a signed job context, committed (the shape of the scheduled jobs). */
async function asJob(c: Pick<PgClient, 'query'>, sql: string, jobName = 'test'): Promise<{ rows: Record<string, unknown>[] }> {
  await c.query('BEGIN');
  try {
    await beginAs(c, null, { via: 'job', jobName });
    const r = await c.query(sql);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}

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
});

describe('settings reference health (4083)', () => {
  it('returns a list of area, ref and problem only, and writes nothing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n;
    const rows = (await asJob(db, 'SELECT settings_reference_health() AS j', 'test')).rows[0].j as { area: string; ref: string; problem: string }[];
    expect(Array.isArray(rows)).toBe(true);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(['area', 'problem', 'ref']);
    expect((await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n).toBe(before);
    await db.query('ROLLBACK');
  });

  it('reports an active link fill whose target field is gone, and an inactive one is left alone', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const lnk = (await db.query(`SELECT register_key, field_code FROM register_links WHERE is_active ORDER BY register_key, field_code LIMIT 1`)).rows[0];
    expect(lnk).toBeTruthy();
    const count = async () => ((await asJob(db, 'SELECT settings_reference_health() AS j', 'test')).rows[0].j as { area: string; problem: string }[]).filter((r) => r.area === 'link_fill').length;
    const before = await count();
    await db.query(`INSERT INTO register_link_fills (register_key, link_field, target_field, source_field, is_active) VALUES ($1, $2, 'no_such_target', 'no_such_source', false)`, [lnk.register_key, lnk.field_code]);
    expect(await count()).toBe(before);                                     // inactive: not checked
    await db.query(`UPDATE register_link_fills SET is_active = true WHERE target_field = 'no_such_target'`);
    expect(await count()).toBe(before + 2);                                 // source and target missing
    await db.query('ROLLBACK');
  });
});
