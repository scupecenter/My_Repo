import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 1098 (FR-9): the declared undo door of the import pipeline. An applied register batch is undone by its uploader or a System Admin, with a reason
 * and a step-up; a created record still in the open flow is voided, an updated record is re-saved with the row's old values, refusals are listed in `held`.
 * Every case runs in a transaction that is rolled back.
 */
const REGION = 7;
const PREFIX = `iu${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;
let userId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
});
afterAll(async () => {
  await db.end();
});

const record = async (siteId: string, state: string, data: Record<string, unknown>) => (await db.query(
  `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), 'risks', $1, $2, false, true, $3, 1, 3, 0, $4, $5::jsonb) RETURNING id`,
  [siteId, REGION, state, adminId, JSON.stringify(data)])).rows[0].id as string;

const batch = async (uploader: string) => (await db.query(
  `INSERT INTO import_batches (template_version_id, source, file_name, file_sha256, status, uploaded_by, rows_total, rows_error, register_key)
   SELECT (SELECT id FROM template_versions LIMIT 1), 'template', $1, $2, 'applied', $3, 1, 0, 'risks' RETURNING id`,
  [`${PREFIX}.xlsx`, randomBytes(16).toString('hex'), uploader])).rows[0].id as string;

const row = (batchId: string, rowNo: number, action: string, recordId: string | null, diff: object) => db.query(
  `INSERT INTO import_batch_rows (batch_id, row_no, sheet, target_entity, target_id, action, payload, diff, errors, decision, register_record_id)
   VALUES ($1, $2, 'Data', 'risks', $3, $4, '{}'::jsonb, $5::jsonb, '[]'::jsonb, 'approved', $3)`,
  [batchId, rowNo, recordId, action, JSON.stringify(diff)]);

/**
 * The correction re-saves through reg_save_record, whose entry door admits the level's holders, or a System Admin only
 * when nobody holds the level (B10). Suites share one database, so whether some earlier suite left an eligible
 * PROJ_SUPPORT holder for the global risks entry cell is not this case's to assume: it names the admin as the entry
 * holder of a region-specific risks cell (region cell beats global), inside the case transaction that rolls back.
 */
const holdEntry = async (): Promise<void> => {
  await db.query(`DELETE FROM matrix_cells WHERE register_key = 'risks' AND level = 1 AND region_id = $1`, [REGION]);
  const c = await db.query(
    `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
     VALUES ('risks', 1, 'any_one'::"MatrixRule", $1, false, now()) RETURNING id`, [REGION]);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [c.rows[0].id, adminId]);
};

/** A statement that must be refused aborts the open transaction: a savepoint keeps the rest of the case running. */
const refuse = async (text: string, params?: unknown[]): Promise<void> => {
  await db.query('SAVEPOINT refuse');
  await expect(db.query(text, params)).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT refuse');
};

describe('import batch undo (1098)', () => {
  it('voids a created record still in the flow and re-saves the old values of an update; the batch closes undone', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await holdEntry();
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const created = await record(site.id, 'entry', { risk_id: `${PREFIX}-C`, risk_statement: `${PREFIX} created` });
    const updated = await record(site.id, 'entry', { risk_id: `${PREFIX}-U`, risk_statement: `${PREFIX} new title` });
    const b = await batch(adminId);
    await row(b, 1, 'create', created, {});
    await row(b, 2, 'update', updated, { risk_statement: { old: `${PREFIX} old title`, new: `${PREFIX} new title` } });
    const r = (await db.query(`SELECT imp_undo_batch($1, 1, 'sent the wrong file', true) AS r`, [b])).rows[0].r as { voided: number; corrected: number; held: unknown[]; status: string };
    expect(r).toMatchObject({ voided: 1, corrected: 1, held: [], status: 'undone' });
    expect((await db.query(`SELECT state FROM register_records WHERE id = $1`, [created])).rows[0].state).toBe('voided');
    const v = await db.query(`SELECT state, data ->> 'risk_statement' AS title FROM register_records WHERE entity_id = (SELECT entity_id FROM register_records WHERE id = $1) ORDER BY version_no DESC LIMIT 1`, [updated]);
    expect(v.rows[0].title).toBe(`${PREFIX} old title`);
    expect((await db.query(`SELECT status FROM import_batches WHERE id = $1`, [b])).rows[0].status).toBe('undone');
    const audit = await db.query(`SELECT action::text AS a FROM audit_log WHERE entity_type = 'import_batch' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [b]);
    expect(audit.rows[0]?.a).toBe('import_batch_undo');
    await db.query('ROLLBACK');
  });
  it('lists a created record already approved, needs the reason and the step-up, and refuses a batch that is not applied or not yours', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}X`.toUpperCase() });
    const approved = await record(site.id, 'approved', { risk_id: `${PREFIX}-A`, risk_statement: `${PREFIX} approved` });
    const b = await batch(adminId);
    await row(b, 1, 'create', approved, {});
    await refuse(`SELECT imp_undo_batch($1, 1, 'no', true)`, [b]);
    await refuse(`SELECT imp_undo_batch($1, 1, 'sent the wrong file', false)`, [b]);
    await refuse(`SELECT imp_undo_batch($1, 99, 'sent the wrong file', true)`, [b]);
    const r = (await db.query(`SELECT imp_undo_batch($1, 1, 'sent the wrong file', true) AS r`, [b])).rows[0].r as { voided: number; held: { row_no: number }[] };
    expect(r.voided).toBe(0);
    expect(r.held.map((h) => h.row_no)).toEqual([1]);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, userId);
    const b2 = await batch(adminId);
    await expect(db.query(`SELECT imp_undo_batch($1, 1, 'sent the wrong file', true)`, [b2])).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});
