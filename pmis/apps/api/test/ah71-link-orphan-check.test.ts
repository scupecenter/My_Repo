import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4174 (AH-71 G-B03): register_link_enforce_orphans(), the orphan check of the enforce decision. Per enforced link it counts the current rows
 * whose value b_register_links would refuse on the next edit: not a record id, no current target in the declared state and type passing the 0410 filters,
 * or another site for a same_site link. register_link_orphans() (0409) counts only a value with no current record of the target at all, so it undercounts
 * what the enforced rule refuses. Read only; nothing is refused or changed. Every case runs inside a transaction that is rolled back.
 */
const REGION = 7;
const PREFIX = `le${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const insert = (key: string, siteId: string, state: string, data: Record<string, unknown>, type: string | null = null) => db.query(
  `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, $5, 1, 3, 0, $6, $7::jsonb) RETURNING id, entity_id`,
  [key, type, siteId, REGION, state, adminId, JSON.stringify(data)]);

describe('link enforce orphan check (migration 4174)', () => {
  it('counts per enforced link exactly the rows the enforced rule would refuse', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const other = await makeSite(db, REGION, { prefix: `${PREFIX}X`.toUpperCase() });
    await db.query(`INSERT INTO register_links (register_key, field_code, target_register, same_site, label_fields, enforce, sort_order)
                    VALUES ('issues', 'le_check_id', 'risks', true, ARRAY['title'], true, 901)`);
    const okTarget = await insert('risks', site.id, 'approved', { title: `${PREFIX} ok` });
    const draftTarget = await insert('risks', site.id, 'entry', { title: `${PREFIX} draft` });
    const farTarget = await insert('risks', other.id, 'approved', { title: `${PREFIX} far` });
    // rows of the source in a state the entry trigger does not govern, so the stored values stand until their next edit
    await insert('issues', site.id, 'approved', { le_check_id: okTarget.rows[0].entity_id });                          // fine
    await insert('issues', site.id, 'approved', { le_check_id: draftTarget.rows[0].entity_id });                       // refused: not an approved risk
    await insert('issues', site.id, 'approved', { le_check_id: farTarget.rows[0].entity_id });                         // refused: another site
    await insert('issues', site.id, 'approved', { le_check_id: '11111111-1111-4111-8111-111111111111' });              // refused: no such record
    await insert('issues', site.id, 'approved', { le_check_id: 'not-an-id' });                                         // refused: not a record id
    await insert('issues', site.id, 'approved', { title: `${PREFIX} blank` });                                         // no value: not counted
    const r = await db.query(
      `SELECT rows_with_value::int AS w, refused_rows::int AS n FROM register_link_enforce_orphans() WHERE register_key = 'issues' AND field_code = 'le_check_id'`);
    expect(r.rows).toEqual([{ w: 5, n: 4 }]);
    // the 0409 report counts only values with no record at all (here: the unknown id and the non-id): the difference is what this check adds
    const old = await db.query(
      `SELECT orphan_rows::int AS n FROM register_link_orphans() WHERE register_key = 'issues' AND field_code = 'le_check_id'`);
    expect(old.rows[0].n).toBe(2);
    // a link that is not enforced is absent from the report (hlc.procurement_record_id stays enforce = false by design, 4163)
    const off = await db.query(
      `SELECT count(*)::int AS n FROM register_link_enforce_orphans() WHERE register_key = 'hlc' AND field_code = 'procurement_record_id'`);
    expect(off.rows[0].n).toBe(0);
    // read only: nothing was refused or changed
    const rows = await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'issues' AND data ? 'le_check_id'`);
    expect(rows.rows[0].n).toBe(5);
    await db.query('ROLLBACK');
  });

  it('a same_site link with no site on the row is not refused for the site, and a wrong record type is refused', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}T`.toUpperCase() });
    await db.query(`INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
                    VALUES ('issues', 'le_typed_id', 'risks', 'vendor', true, ARRAY['title'], true, 902)`);
    const typed = await insert('risks', site.id, 'approved', { title: `${PREFIX} typed` }, 'vendor');
    const untyped = await insert('risks', site.id, 'approved', { title: `${PREFIX} untyped` });
    await insert('issues', site.id, 'approved', { le_typed_id: typed.rows[0].entity_id });      // fine
    await insert('issues', site.id, 'approved', { le_typed_id: untyped.rows[0].entity_id });    // refused: another record type
    await db.query(`INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
                    VALUES (gen_random_uuid(), 'issues', NULL, NULL, NULL, true, true, 'approved', 1, 3, 0, $1, $2::jsonb)`,
      [adminId, JSON.stringify({ le_typed_id: untyped.rows[0].entity_id })]);           // global row: no site check, but the type still refuses
    const r = await db.query(
      `SELECT rows_with_value::int AS w, refused_rows::int AS n FROM register_link_enforce_orphans() WHERE register_key = 'issues' AND field_code = 'le_typed_id'`);
    expect(r.rows).toEqual([{ w: 3, n: 2 }]);
    await db.query('ROLLBACK');
  });
});
