import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 9563: an import recalculates derived (computed) values. The template version check, the import audit and the undo already
 * existed; what is verified and governed here is the recalculation itself: a record written by an import carries fresh derived values
 * (a stale value in the file never wins), an applied batch can be recalculated as a whole with an audit row, internal imports are on
 * by default, external imports are off by default, and a register can be switched off. Every case runs in a rolled-back transaction.
 */
const REGION = 7;
const PREFIX = `ir${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const field = (code: string, derived: boolean, options: object | null) => db.query(
  `INSERT INTO register_fields (register_key, code, label_en, field_type, required, derived, sort_order, is_active, options)
   VALUES ('risks', $1, $1, 'number', false, $2, 990, true, $3::jsonb)`,
  [code, derived, options ? JSON.stringify(options) : null]);

const record = async (siteId: string, data: Record<string, unknown>) => (await db.query(
  `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), 'risks', $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id, data`,
  [siteId, REGION, adminId, JSON.stringify(data)])).rows[0] as { id: string; data: Record<string, unknown> };

const batch = async (source: string, status = 'applied') => (await db.query(
  `INSERT INTO import_batches (template_version_id, source, file_name, file_sha256, status, uploaded_by, rows_total, rows_error, register_key)
   SELECT (SELECT id FROM template_versions LIMIT 1), $1, $2, $3, $5, $4, 1, 0, 'risks' RETURNING id`,
  [source, `${PREFIX}.xlsx`, randomBytes(16).toString('hex'), adminId, status])).rows[0].id as string;

const row = (batchId: string, recordId: string) => db.query(
  `INSERT INTO import_batch_rows (batch_id, row_no, sheet, target_entity, target_id, action, payload, diff, errors, decision, register_record_id)
   VALUES ($1, 1, 'Data', 'risks', $2, 'create', '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, 'approved', $2)`,
  [batchId, recordId]);

const setting = async () => (await db.query(`SELECT imp_recalculate_derivatives_json() AS j`)).rows[0].j as {
  default: boolean; external: boolean; registers: Record<string, boolean>; version: number; can_edit: boolean;
};

describe('import recalculates derivatives (9563)', () => {
  it('defaults: internal on, external off; the setting changes only with a reason and the current version, and is audited', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const cur = await setting();
    expect(cur.default).toBe(true);
    expect(cur.external).toBe(false);
    await db.query('SAVEPOINT refuse');
    await expect(db.query(`SELECT admin_set_imp_recalculate_derivatives(true, true, '{"no_such_register": true}'::jsonb, 'switch external on', $1)`, [cur.version])).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT refuse');
    const next = (await db.query(
      `SELECT admin_set_imp_recalculate_derivatives(true, false, '{"risks": false}'::jsonb, 'pause recalculation for risks', $1) AS j`, [cur.version])).rows[0].j;
    expect(next.registers).toEqual({ risks: false });
    const audit = await db.query(
      `SELECT action::text AS a FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'imports.recalculate_derivatives' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.a).toBe('imp_recalculate_derivatives_update');
    await db.query('ROLLBACK');
  });

  it('a record written by an import carries the derived value from its inputs, never the stale value of the file', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    await field(`${PREFIX}_a`, false, null);
    await field(`${PREFIX}_b`, false, null);
    await field(`${PREFIX}_total`, true, { formula: { op: 'sum', a: `${PREFIX}_a`, b: `${PREFIX}_b` } });
    const made = await record(site.id, { risk_id: `${PREFIX}-1`, [`${PREFIX}_a`]: 2, [`${PREFIX}_b`]: 3, [`${PREFIX}_total`]: 999 });
    expect(made.data[`${PREFIX}_total`]).toBe(5);
    await db.query('ROLLBACK');
  });

  it('recalculating an applied batch fills a derived column added after the import and audits it; per-register off and external off skip', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}B`.toUpperCase() });
    await field(`${PREFIX}_a`, false, null);
    await field(`${PREFIX}_b`, false, null);
    const made = await record(site.id, { risk_id: `${PREFIX}-2`, [`${PREFIX}_a`]: 4, [`${PREFIX}_b`]: 6 });
    // the derived column arrives after the import: the imported record is stale until the recalculation runs
    await field(`${PREFIX}_total`, true, { formula: { op: 'sum', a: `${PREFIX}_a`, b: `${PREFIX}_b` } });
    const b = await batch('template');
    await row(b, made.id);
    const r = (await db.query(`SELECT imp_recalculate_batch_derivatives($1) AS r`, [b])).rows[0].r;
    expect(r).toMatchObject({ register_key: 'risks', external: false, recalculated: 1, skipped: false });
    const after = await db.query(`SELECT data -> $2 AS total FROM register_records WHERE id = $1`, [made.id, `${PREFIX}_total`]);
    expect(after.rows[0].total).toBe(10);
    const audit = await db.query(
      `SELECT action::text AS a FROM audit_log WHERE entity_type = 'import_batch' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [b]);
    expect(audit.rows[0]?.a).toBe('import_recalculate_derivatives');
    // an external batch is off by default
    const ext = await batch('external_probe');
    await row(ext, made.id);
    const skippedExt = (await db.query(`SELECT imp_recalculate_batch_derivatives($1) AS r`, [ext])).rows[0].r;
    expect(skippedExt).toMatchObject({ external: true, recalculated: 0, skipped: true });
    // the register switched off skips even an internal batch
    const cur = await setting();
    await db.query(`SELECT admin_set_imp_recalculate_derivatives(true, false, '{"risks": false}'::jsonb, 'pause recalculation for risks', $1)`, [cur.version]);
    const skippedReg = (await db.query(`SELECT imp_recalculate_batch_derivatives($1) AS r`, [b])).rows[0].r;
    expect(skippedReg).toMatchObject({ recalculated: 0, skipped: true });
    await db.query('ROLLBACK');
  });

  it('becoming applied recalculates by itself (AUTO-G13 caller): no manual call, audited once, idempotent', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}C`.toUpperCase() });
    await field(`${PREFIX}_a`, false, null);
    await field(`${PREFIX}_b`, false, null);
    const made = await record(site.id, { risk_id: `${PREFIX}-3`, [`${PREFIX}_a`]: 7, [`${PREFIX}_b`]: 8 });
    await field(`${PREFIX}_total`, true, { formula: { op: 'sum', a: `${PREFIX}_a`, b: `${PREFIX}_b` } });
    const b = await batch('template', 'validated');
    await row(b, made.id);
    const before = await db.query(`SELECT data -> $2 AS total FROM register_records WHERE id = $1`, [made.id, `${PREFIX}_total`]);
    expect(before.rows[0].total ?? null).toBeNull();
    await db.query(`UPDATE import_batches SET status = 'applied' WHERE id = $1`, [b]);
    const after = await db.query(`SELECT data -> $2 AS total FROM register_records WHERE id = $1`, [made.id, `${PREFIX}_total`]);
    expect(after.rows[0].total).toBe(15);
    const audits = await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'import_batch' AND entity_id = $1 AND action::text = 'import_recalculate_derivatives'`, [b]);
    expect(audits.rows[0].n).toBe(1);
    // a later update that does not cross into applied does not re-fire
    await db.query(`UPDATE import_batches SET rows_total = rows_total WHERE id = $1`, [b]);
    const again = await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'import_batch' AND entity_id = $1 AND action::text = 'import_recalculate_derivatives'`, [b]);
    expect(again.rows[0].n).toBe(1);
    await db.query('ROLLBACK');
  });
});
