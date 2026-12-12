import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 4128 (F13): the table links (register_table_links, 1088/1089) join the register-link coverage — unioned orphan and
 * conflict reports, the link_empty alert catalogue, the record_related link list, an opt-in enforce column (default off) checked by
 * register_link_rules(), and link triggers over table links whose target is a register (guard trigger replacing the FK).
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

const INS_REC = `INSERT INTO register_records (entity_id, register_key, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
  VALUES (gen_random_uuid(), $1, NULL, true, true, $2, 1, 3, 0, $3::jsonb, $4, now()) RETURNING id, entity_id`;

describe('table links coverage (4128)', () => {
  it('adds enforce (default off) and a pairs door for register-targeted table links', async () => {
    await db.query('BEGIN');
    const col = await db.query(`SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'register_table_links' AND column_name = 'enforce'`);
    expect(col.rows[0]).toMatchObject({ is_nullable: 'NO', column_default: 'false' });
    const pairs = await db.query(`SELECT register_key, field_code, target_register FROM register_table_link_pairs() ORDER BY 1, 2`);
    expect(pairs.rows).toContainEqual({ register_key: 'rf_design', field_code: 'site_owner_contact_id', target_register: 'contractors' });
    expect(pairs.rows.every((r: { target_register: string }) => r.target_register !== '')).toBe(true);
    await db.query('ROLLBACK');
  });

  it('register_link_orphans() counts a dangling table-link id', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const dangling = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    await db.query(INS_REC, ['rf_design', 'approved', JSON.stringify({ hld_doc_id: dangling, cluster_link_id: dangling }), adminId]);
    const rows = (await db.query(`SELECT * FROM register_link_orphans()`)).rows;
    const hld = rows.find((r: { register_key: string; field_code: string }) => r.register_key === 'rf_design' && r.field_code === 'hld_doc_id');
    const clu = rows.find((r: { register_key: string; field_code: string }) => r.register_key === 'rf_design' && r.field_code === 'cluster_link_id');
    expect(hld).toBeTruthy();
    expect(hld.target_register).toBe('document_slot');
    expect(Number(hld.rows_with_value)).toBeGreaterThanOrEqual(1);
    expect(Number(hld.orphan_rows)).toBeGreaterThanOrEqual(1);
    expect(Number(clu.orphan_rows)).toBeGreaterThanOrEqual(1);
    await db.query('ROLLBACK');
  });

  it('register_link_conflicts() lists the table links too', async () => {
    await db.query('BEGIN');
    const rows = (await db.query(`SELECT * FROM register_link_conflicts()`)).rows;
    const clu = rows.find((r: { register_key: string; field_code: string }) => r.register_key === 'rf_design' && r.field_code === 'cluster_link_id');
    const tc = rows.find((r: { register_key: string; field_code: string }) => r.register_key === 'deliverables' && r.field_code === 'task_code');
    expect(clu).toBeTruthy();
    expect(tc).toBeTruthy();
    expect(tc.target_register).toBe('task_definition');
    await db.query('ROLLBACK');
  });

  it('enforce stays off by default and, when switched on, refuses a bogus id but admits a real cluster', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    // default off: a bogus value inserts fine
    await db.query(INS_REC, ['rf_design', 'entry', JSON.stringify({ cluster_link_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }), adminId]);
    await db.query(`UPDATE register_table_links SET enforce = true WHERE register_key = 'rf_design' AND field_code = 'cluster_link_id'`);
    await db.query('SAVEPOINT a');
    await expect(db.query(INS_REC, ['rf_design', 'entry', JSON.stringify({ cluster_link_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }), adminId])).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    const cluster = (await db.query(`INSERT INTO clusters (cluster_code, name, is_global) VALUES ('TESTF13', 'F13 test cluster', true) RETURNING id`)).rows[0];
    const ok = await db.query(INS_REC, ['rf_design', 'entry', JSON.stringify({ cluster_link_id: cluster.id }), adminId]);
    expect(ok.rows[0].id).toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('admits a link trigger over a register-targeted table link and refuses an undeclared pair', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const ins = await db.query(
      `INSERT INTO link_triggers (register_key, field_code, source_field, target_field) VALUES ('rf_design', 'site_owner_contact_id', 'notes', 'notes') RETURNING id`);
    expect(ins.rows[0].id).toBeTruthy();
    await expect(
      db.query(`INSERT INTO link_triggers (register_key, field_code, source_field, target_field) VALUES ('rf_design', 'not_a_link', 'notes', 'notes')`),
    ).rejects.toThrow();
    await db.query('ROLLBACK');
  });

  it('record_related reads the unioned link list without error', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const rec = (await db.query(INS_REC, ['rf_design', 'entry', '{}', adminId])).rows[0];
    const rel = (await db.query(`SELECT record_related('rf_design', $1) AS j`, [rec.entity_id])).rows[0].j;
    expect(Array.isArray(rel)).toBe(true);
    await db.query('ROLLBACK');
  });
});
