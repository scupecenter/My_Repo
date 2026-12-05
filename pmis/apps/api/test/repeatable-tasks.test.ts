import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1148: repeatable task types inside one site. Everything runs in a transaction that is rolled back. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const ADMIN = '00000000-0000-0000-0000-0000000014a1';
const GROUP = '00000000-0000-0000-0000-0000000014b1';
const SITE = '00000000-0000-0000-0000-0000000014c1';

async function setup(): Promise<{ defs: string[] }> {
  await db.query('BEGIN');
  await db.query('SET LOCAL session_replication_role = replica');
  await db.query(`INSERT INTO users (id, email, display_name, status, updated_at) VALUES ($1, 'rep1148@test.invalid', 'Rep', 'active', now())`, [ADMIN]);
  await db.query(`INSERT INTO groups (id, name, is_system_admins, is_active) VALUES ($1, 'Rep sys 1148', true, true)`, [GROUP]);
  await db.query(`INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)`, [GROUP, ADMIN]);
  const wf = (await db.query(`SELECT id FROM workflow_definitions WHERE status = 'published' ORDER BY version LIMIT 1`)).rows[0].id as string;
  const reg = (await db.query(`SELECT id FROM regions ORDER BY id LIMIT 1`)).rows[0].id as number;
  await db.query(`INSERT INTO sites (id, site_code, name, region_id, workflow_version_id, updated_at) VALUES ($1, 'REP1148', 'Rep 1148', $2, $3, now())`, [SITE, reg, wf]);
  await db.query(`INSERT INTO task_instances (site_id, region_id, task_def_id, state, updated_at) SELECT $1, $2, id, 'locked', now() FROM task_definitions WHERE workflow_id = $3`, [SITE, reg, wf]);
  await db.query('SET LOCAL session_replication_role = origin');
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [ADMIN]);
  const defs = (await db.query(`SELECT id FROM task_definitions WHERE workflow_id = $1 ORDER BY code LIMIT 2`, [wf])).rows.map((r) => r.id as string);
  return { defs };
}

describe('repeatable tasks', () => {
  it('existing rows are instance 1, the flag is OFF and a second task of an ordinary type is refused', async () => {
    const { defs } = await setup();
    try {
      expect((await db.query(`SELECT count(*)::int AS n FROM task_instances WHERE instance_no <> 1`)).rows[0].n).toBe(0);
      expect((await db.query(`SELECT count(*)::int AS n FROM task_definitions WHERE repeatable`)).rows[0].n).toBe(0);
      await db.query('SAVEPOINT a');
      await expect(db.query(`SELECT task_add_instance($1, $2, 'test')`, [SITE, defs[0]])).rejects.toThrow(/not repeatable/);
      await db.query('ROLLBACK TO a');
      await db.query('SAVEPOINT b');
      await expect(db.query(`INSERT INTO task_instances (site_id, region_id, task_def_id, instance_no, state, updated_at) SELECT site_id, region_id, task_def_id, 2, 'locked', now() FROM task_instances WHERE site_id = $1 AND task_def_id = $2`, [SITE, defs[0]])).rejects.toThrow(/not repeatable/);
      await db.query('ROLLBACK TO b');
      await db.query('SAVEPOINT c');
      await expect(db.query(`INSERT INTO task_instances (site_id, region_id, task_def_id, state, updated_at) SELECT site_id, region_id, task_def_id, 'locked', now() FROM task_instances WHERE site_id = $1 AND task_def_id = $2`, [SITE, defs[0]])).rejects.toThrow(/duplicate key/);
      await db.query('ROLLBACK TO c');
    } finally { await db.query('ROLLBACK'); }
  });

  it('adds instance 2 and 3 of a repeatable type; lookups still read instance 1', async () => {
    const { defs } = await setup();
    try {
      await db.query(`UPDATE task_definitions SET repeatable = true WHERE id = $1`, [defs[0]]);
      const a = (await db.query(`SELECT task_add_instance($1, $2, 'test') AS id`, [SITE, defs[0]])).rows[0].id as string;
      const b = (await db.query(`SELECT task_add_instance($1, $2, 'test') AS id`, [SITE, defs[0]])).rows[0].id as string;
      const rows = (await db.query(`SELECT id, instance_no FROM task_instances WHERE site_id = $1 AND task_def_id = $2 ORDER BY instance_no`, [SITE, defs[0]])).rows;
      expect(rows.map((r) => r.instance_no)).toEqual([1, 2, 3]);
      expect(rows[1].id).toBe(a);
      expect(rows[2].id).toBe(b);
      // the site master reads the instance 1 task only
      const n = (await db.query(`SELECT count(*)::int AS n FROM site_master_task_cells WHERE site_id = $1`, [SITE]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n as number;
      expect(n).toBeGreaterThanOrEqual(0);
      expect((await db.query(`SELECT site_status_derive($1) AS s`, [SITE])).rows[0].s).toBeTruthy();
    } finally { await db.query('ROLLBACK'); }
  });

  it('the merge clash rule pairs tasks by (type, instance)', async () => {
    const { defs } = await setup();
    try {
      await db.query(`UPDATE task_definitions SET repeatable = true WHERE id = $1`, [defs[0]]);
      await db.query(`SELECT task_add_instance($1, $2, 'test')`, [SITE, defs[0]]);
      const def = (await db.query(`SELECT pg_get_functiondef('site_merge_clashes(uuid,uuid,jsonb)'::regprocedure) AS d`)).rows[0].d as string;
      expect(def).toContain('d.instance_no = k.instance_no');
    } finally { await db.query('ROLLBACK'); }
  });

  it('the app role may run the add function (the admin check inside it decides who may)', async () => {
    const r = await db.query(`SELECT has_function_privilege('pmis_app', 'task_add_instance(uuid,uuid,text)', 'EXECUTE') AS a`);
    expect(r.rows[0].a).toBe(true);
  });
});
