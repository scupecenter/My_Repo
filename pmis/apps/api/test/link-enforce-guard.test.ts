import { randomBytes, randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** Migration 4081 (links review gap 5): Enforce on a register link is refused while existing records break it. */
const REGION = 7;
const PREFIX = `lg${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is rolled back. */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'door_test' });
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
};

const check = async (reg: string, field: string) => (await asJob(() => db.query('SELECT register_link_enforce_check($1, $2) AS j', [reg, field]))).rows[0].j as Record<string, unknown> | null;

/** A fixture record written straight in, as in register-links.test.ts; state 'approved' keeps the entry link trigger out of the fixture. */
const insert = async (key: string, siteId: string, state: string, data: Record<string, unknown>, type: string | null = null) => (await db.query(
  `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, $5, 1, 3, 0, $6, $7::jsonb) RETURNING id, entity_id`,
  [key, type, siteId, REGION, state, adminId, JSON.stringify(data)])).rows[0] as { id: string; entity_id: string };

/** Runs one statement that must be refused with existing_data, inside a savepoint so the fixture transaction survives. */
const refused = async (sql: string, params: unknown[] = []) => {
  await db.query('SAVEPOINT refusal');
  let message: string | null = null;
  try {
    await db.query(sql, params);
  } catch (e) {
    const err = e as { message?: string; detail?: string; code?: string }; message = `${err.message ?? ''} ${err.detail ?? ''} ${err.code ?? ''}`;
  }
  await db.query('ROLLBACK TO SAVEPOINT refusal');
  expect(message).toMatch(/existing_data|point at nothing|Not switched on/);
};

describe('link enforce guard (4081)', () => {
  it('the save door calls the guard with the target register, before the update and before the insert (patched in place)', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.admin_register_link_catalogue_save(jsonb,text,integer)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def.match(/register_link_enforce_guard/g)!.length).toBeGreaterThanOrEqual(2);
    // a new link is checked against the target it is about to be declared with, and that check runs before its INSERT
    expect(def).toContain(`register_link_enforce_guard(e ->> 'from_register', e ->> 'field', coalesce((e ->> 'same_site')::boolean, false), e ->> 'to_register')`);
    expect(def.lastIndexOf('register_link_enforce_guard')).toBeLessThan(def.indexOf('INSERT INTO public.register_links'));
    expect(def).toContain('o.target_register');
  });

  it('counts the three kinds of rows for a declared link, and nothing for an unknown one', async () => {
    const c = await check('warehouse', 'procurement_order_id');
    expect(c).not.toBeNull();
    for (const k of ['rows_with_value', 'orphan_rows', 'other_site_rows']) expect(Number(c![k])).toBeGreaterThanOrEqual(0);
    expect(Number(c!.orphan_rows)).toBeLessThanOrEqual(Number(c!.rows_with_value));
    expect(await check('warehouse', 'no_such_field')).toBeNull();
    expect(JSON.stringify(c)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // counts only, no ids
  });

  it('the guard refuses exactly when the check finds rows that break the link, and writes nothing', async () => {
    const c = (await check('warehouse', 'procurement_order_id'))!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await db.query('SELECT count(*)::int AS n FROM register_links WHERE enforce')).rows[0].n;
    let code: string | null = null;
    try {
      await db.query(`SELECT register_link_enforce_guard('warehouse', 'procurement_order_id', false, 'procurement')`);
    } catch (e) {
      code = (e as { message?: string }).message ?? 'error';
    }
    await db.query('ROLLBACK');
    if (Number(c.orphan_rows) > 0) expect(code).not.toBeNull();
    else expect(code).toBeNull();
    const after = (await db.query('SELECT count(*)::int AS n FROM register_links WHERE enforce')).rows[0].n;
    expect(after).toBe(before);
  });

  it('switching off is not blocked: an unchanged save of an already enforced link does not call the guard path', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.admin_register_link_catalogue_save(jsonb,text,integer)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain('NOT o.enforce');
  });

  it('fixture: a voided, in-entry or wrong-type target is an orphan, exactly as on save; the guard refuses', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
      const other = await makeSite(db, REGION, { prefix: `${PREFIX}X`.toUpperCase() });
      const good = await insert('risks', site.id, 'approved', { title: 'good' }, 'guard_type_a');
      const voided = await insert('risks', site.id, 'voided', { title: 'voided' }, 'guard_type_a');
      const inEntry = await insert('risks', site.id, 'entry', { title: 'in entry' }, 'guard_type_a');
      const wrongType = await insert('risks', site.id, 'approved', { title: 'wrong type' }, 'guard_type_b');
      const far = await insert('risks', other.id, 'approved', { title: 'other site' }, 'guard_type_a');
      await db.query(`INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
                      VALUES ('issues', 'guard_fixture_id', 'risks', 'guard_type_a', false, ARRAY['title'], false, 990)`);
      // REL-19 guard refuses new dangling references; relax it inside this
      // transaction only to plant the legacy orphan data the guard counts.
      await db.query(`UPDATE polymorphic_ref_registry SET enforce_mode = 'report' WHERE child_table = 'record_links'`);
      for (const v of [good.entity_id, voided.entity_id, inEntry.entity_id, wrongType.entity_id, far.entity_id, randomUUID(), 'not-an-id', '']) {
        await insert('issues', site.id, 'approved', { guard_fixture_id: v });
      }
      await insert('issues', site.id, 'voided', { guard_fixture_id: randomUUID() }); // a voided source row is not counted
      const c = (await db.query(`SELECT register_link_enforce_check('issues', 'guard_fixture_id') AS j`)).rows[0].j;
      expect(c).toMatchObject({ register: 'issues', field: 'guard_fixture_id', target_register: 'risks', rows_with_value: 7, orphan_rows: 5, other_site_rows: 1 });
      await refused(`SELECT register_link_enforce_guard('issues', 'guard_fixture_id', false, 'risks')`);
      // a declared link keeps its own target: naming a clean register instead does not bypass the guard
      await refused(`SELECT register_link_enforce_guard('issues', 'guard_fixture_id', false, 'issues')`);
      // other-site alone: shown, not blocking, until same site is on
      await db.query(`INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
                      VALUES ('issues', 'guard_fixture2_id', 'risks', 'guard_type_a', false, ARRAY['title'], false, 991)`);
      await insert('issues', site.id, 'approved', { guard_fixture2_id: far.entity_id });
      await insert('issues', site.id, 'approved', { guard_fixture2_id: good.entity_id });
      const c2 = (await db.query(`SELECT register_link_enforce_check('issues', 'guard_fixture2_id') AS j`)).rows[0].j;
      expect(c2).toMatchObject({ rows_with_value: 2, orphan_rows: 0, other_site_rows: 1 });
      await db.query(`SELECT register_link_enforce_guard('issues', 'guard_fixture2_id', false, 'risks')`); // clean without same site
      await refused(`SELECT register_link_enforce_guard('issues', 'guard_fixture2_id', true, 'risks')`);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('fixture: a new link declared with Enforce over orphan data is refused before it exists', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const site = await makeSite(db, REGION, { prefix: `${PREFIX}N`.toUpperCase() });
      const voided = await insert('risks', site.id, 'voided', { title: 'voided target' });
      // no register_links row for this field: the check takes the target it would be declared with
      await insert('issues', site.id, 'approved', { guard_new_id: randomUUID() });
      await insert('issues', site.id, 'approved', { guard_new_id: voided.entity_id });
      const unknown = (await db.query(`SELECT register_link_enforce_check('issues', 'guard_new_id') AS j`)).rows[0].j;
      expect(unknown).toBeNull(); // the declared-link read still knows nothing of it
      const c = (await db.query(`SELECT register_link_enforce_check('issues', 'guard_new_id', 'risks') AS j`)).rows[0].j;
      expect(c).toMatchObject({ target_register: 'risks', rows_with_value: 2, orphan_rows: 2, other_site_rows: 0 });
      await refused(`SELECT register_link_enforce_guard('issues', 'guard_new_id', false, 'risks')`);
      // and through the save door itself: declaring it with Enforce is refused and declares nothing
      const f = await db.query(`SELECT code FROM register_fields f WHERE f.register_key = 'risks' AND f.field_type = 'text' AND NOT f.derived
                                AND NOT EXISTS (SELECT 1 FROM register_links k WHERE k.register_key = f.register_key AND k.field_code = f.code)
                                ORDER BY f.sort_order DESC LIMIT 1`);
      const field = f.rows[0].code as string;
      await insert('risks', site.id, 'approved', { [field]: randomUUID() });
      const cur = (await db.query(`SELECT register_link_catalogue() AS j`)).rows[0].j as { links: unknown[]; version: number };
      const links = [...cur.links, { from_register: 'risks', field, to_register: 'issues', enforce: true }];
      await refused(`SELECT admin_register_link_catalogue_save($1::jsonb, 'declare an enforced link over orphan data', $2::int)`, [JSON.stringify(links), cur.version]);
      const row = await db.query(`SELECT count(*)::int AS n FROM register_links WHERE register_key = 'risks' AND field_code = $1`, [field]);
      expect(row.rows[0].n).toBe(0);
      // a new link over clean data is allowed by the guard
      const good = await insert('risks', site.id, 'approved', { title: 'clean target' });
      await insert('issues', site.id, 'approved', { guard_new_clean_id: good.entity_id });
      await db.query(`SELECT register_link_enforce_guard('issues', 'guard_new_clean_id', true, 'risks')`);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
