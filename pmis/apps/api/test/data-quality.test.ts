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
});

describe('settings reference health (4080)', () => {
  it('returns a list of area, ref and problem only, and writes nothing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n;
    const rows = (await db.query('SELECT settings_reference_health() AS j')).rows[0].j as { area: string; ref: string; problem: string }[];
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
    const count = async () => ((await db.query('SELECT settings_reference_health() AS j')).rows[0].j as { area: string; problem: string }[]).filter((r) => r.area === 'link_fill').length;
    const before = await count();
    await db.query(`INSERT INTO register_link_fills (register_key, link_field, target_field, source_field, is_active) VALUES ($1, $2, 'no_such_target', 'no_such_source', false)`, [lnk.register_key, lnk.field_code]);
    expect(await count()).toBe(before);                                     // inactive: not checked
    await db.query(`UPDATE register_link_fills SET is_active = true WHERE target_field = 'no_such_target'`);
    expect(await count()).toBe(before + 2);                                 // source and target missing
    await db.query('ROLLBACK');
  });
});

describe('settings reference health extension (4152)', () => {
  it('reports a radar entry whose register is unknown and one whose date field is gone', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const radar = { enabled: true, registers: { zzz_no_register: { field: 'whatever', lead_days: [7] }, gecol: { field: 'no_such_field', lead_days: [7] } } };
    await db.query(`INSERT INTO settings (key, value) VALUES ('expiry.radar', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = $1::jsonb`, [JSON.stringify(radar)]);
    const rows = (await db.query('SELECT settings_reference_health() AS j')).rows[0].j as { area: string; ref: string; problem: string }[];
    expect(rows).toContainEqual({ area: 'radar_entry', ref: 'zzz_no_register', problem: 'register_unknown' });
    expect(rows).toContainEqual({ area: 'radar_entry', ref: 'gecol', problem: 'field_missing' });
    await db.query('ROLLBACK');
  });

  it('sla_end_ref_valid keeps the closed grammar and resolves each register event to a live field', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const v = async (r: string | null) => (await db.query('SELECT sla_end_ref_valid($1) AS ok', [r])).rows[0].ok;
    expect(await v(null)).toBe(true);
    expect(await v('task.layout_submitted_date')).toBe(true);       // built-in task values date (0074)
    expect(await v('gecol.installation_finish')).toBe(true);        // live seed field (0019:281)
    expect(await v('gecol.no_such_field')).toBe(false);             // not in the closed list
    await db.query(`UPDATE register_fields SET is_active = false WHERE register_key = 'gecol' AND code = 'installation_finish'`);
    expect(await v('gecol.installation_finish')).toBe(false);       // retired field stops the event
    await db.query('ROLLBACK');
  });
});
