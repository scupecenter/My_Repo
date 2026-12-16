import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4331 (links review gap 21): export_link_defs() and export_link_label_map() against a real database. Every case runs inside a
 * transaction that is rolled back, so no record or declaration stays in the shared database.
 */
const REGION = 7;
const PREFIX = `xl${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const insert = (key: string, siteId: string, state: string, data: Record<string, unknown>) => db.query(
  `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), $1, NULL, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb) RETURNING id, entity_id`,
  [key, siteId, REGION, state, adminId, JSON.stringify(data)]);

const map = (ids: string[], field = 'procurement_order_id', register = 'warehouse') =>
  db.query(`SELECT export_link_label_map($1, $2, $3::uuid[]) AS m`, [register, field, ids]);

describe('export link labels against the database (4331)', () => {
  it('export_link_defs lists the active declared links of a register in sort order, and [] for a register without links', async () => {
    await db.query('BEGIN');
    const w = await db.query(`SELECT export_link_defs('warehouse') AS j`);
    expect(w.rows[0].j).toEqual([{ field: 'procurement_order_id', target_register: 'procurement' }]);
    const f = await db.query(`SELECT export_link_defs('financial_advances') AS j`);
    expect((f.rows[0].j as { field: string }[]).map((x) => x.field)).toEqual(['procurement_record_id', 'advance_id', 'parent_advance_id']);
    expect((await db.query(`SELECT export_link_defs('no_such_register') AS j`)).rows[0].j).toEqual([]);
    await db.query('ROLLBACK');
  });

  it('a link switched off leaves the defs and its label map is empty', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}I`.toUpperCase() });
    const rec = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-PO-I` });
    await db.query(`UPDATE register_links SET is_active = false WHERE register_key = 'warehouse' AND field_code = 'procurement_order_id'`);
    expect((await db.query(`SELECT export_link_defs('warehouse') AS j`)).rows[0].j).toEqual([]);
    expect((await map([rec.rows[0].entity_id])).rows[0].m).toEqual({});
    await db.query('ROLLBACK');
  });

  it('the label map writes the label of each id, built with the link label fields', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}L`.toUpperCase() });
    const both = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-PO1`, pr_no: `${PREFIX}-PR1` });
    const one = await insert('procurement', site.id, 'approved', { pr_no: `${PREFIX}-PR2` });
    const blank = await insert('procurement', site.id, 'approved', { order_status: 'Active' });
    const m = (await map([both.rows[0].entity_id, one.rows[0].entity_id, blank.rows[0].entity_id])).rows[0].m as Record<string, string>;
    // the catalogue (0410) declares the label as the first filled of po_wo_no|pr_no, then the external party
    expect(m[both.rows[0].entity_id]).toBe(`${PREFIX}-PO1`);
    expect(m[one.rows[0].entity_id]).toBe(`${PREFIX}-PR2`);
    // no label field filled: the short id, as the pickers fall back
    expect(m[blank.rows[0].entity_id]).toBe((blank.rows[0].entity_id as string).slice(0, 8));
    await db.query('ROLLBACK');
  });

  it('the id may be a version row of the record (the `hlc` register links), and the current version gives the label', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}V`.toUpperCase() });
    const entity = randomBytes(16).toString('hex');
    const entityId = `${entity.slice(0, 8)}-${entity.slice(8, 12)}-${entity.slice(12, 16)}-${entity.slice(16, 20)}-${entity.slice(20)}`;
    const v = (no: number, current: boolean, po: string) => db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES ($1, $2, 'procurement', NULL, $3, $4, false, $5, 'approved', 1, 3, 0, $6, $7::jsonb) RETURNING id`,
      [entityId, no, site.id, REGION, current, adminId, JSON.stringify({ po_wo_no: po })]);
    const v1 = await v(1, false, `${PREFIX}-OLD`);
    const v2 = await v(2, true, `${PREFIX}-NEW`);
    const m = (await map([v1.rows[0].id, v2.rows[0].id])).rows[0].m as Record<string, string>;
    expect(m[v1.rows[0].id]).toBe(`${PREFIX}-NEW`);
    expect(m[v2.rows[0].id]).toBe(`${PREFIX}-NEW`);
    await db.query('ROLLBACK');
  });

  it('a voided record, an empty id list, an unknown link and an id that points nowhere give no label', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}X`.toUpperCase() });
    const voided = await insert('procurement', site.id, 'voided', { po_wo_no: `${PREFIX}-GONE` });
    expect((await map([voided.rows[0].entity_id])).rows[0].m).toEqual({});
    expect((await map([])).rows[0].m).toEqual({});
    expect((await map([voided.rows[0].entity_id], 'no_such_field')).rows[0].m).toEqual({});
    expect((await map([voided.rows[0].entity_id], 'procurement_order_id', 'no_such_register')).rows[0].m).toEqual({});
    expect((await map(['11111111-1111-4111-8111-111111111111'])).rows[0].m).toEqual({});
    await db.query('ROLLBACK');
  });

  it('labels under the caller own rights: a caller without a view right of the target register gets no label', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}R`.toUpperCase() });
    const rec = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-PO-R` });
    await beginAs(db, adminId);
    expect((await map([rec.rows[0].entity_id])).rows[0].m).toEqual({ [rec.rows[0].entity_id]: `${PREFIX}-PO-R` });
    const outsider = await makeUser(db);
    await beginAs(db, outsider.id);
    expect((await map([rec.rows[0].entity_id])).rows[0].m).toEqual({});
    await db.query('ROLLBACK');
  });
});
