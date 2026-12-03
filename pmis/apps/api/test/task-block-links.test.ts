import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** Migration 4099 (LNK-S4 opt-in rules): off by default, admin only, validated, audited. Everything runs in a rolled-back transaction. */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('task block links (4099)', () => {
  it('starts empty, creates a rule off, validates, switches on and off, and audits', async () => {
    const reg = (await db.query(`SELECT x AS k FROM register_link_pairs() p, LATERAL unnest(ARRAY[p.register_key, p.target_register]) x ORDER BY 1 LIMIT 1`)).rows[0]?.k as string | undefined;
    const task = (await db.query(`SELECT code FROM task_definitions ORDER BY code LIMIT 1`)).rows[0]?.code as string | undefined;
    expect(reg, 'a register in a declared link').toBeTruthy();
    expect(task, 'a task definition').toBeTruthy();
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(/./); await db.query('ROLLBACK TO s'); };
    expect(((await db.query('SELECT task_block_links_json() AS j')).rows[0].j as J).rules).toEqual([]);
    await fails(() => db.query(`SELECT task_block_link_save(NULL::uuid, $1, $2, false, 'x') AS j`, [reg, task]));                       // reason too short
    await fails(() => db.query(`SELECT task_block_link_save(NULL::uuid, 'no_such_register', $1, false, 'Unknown register') AS j`, [task]));
    await fails(() => db.query(`SELECT task_block_link_save(NULL::uuid, $1, 'NO-SUCH-TASK', false, 'Unknown task') AS j`, [reg]));
    const id = (await db.query(`SELECT task_block_link_save(NULL::uuid, $1, $2, NULL, 'Add the rule') AS j`, [reg, task])).rows[0].j.id as string;
    const rule = async () => (((await db.query('SELECT task_block_links_json() AS j')).rows[0].j as J).rules as J[]).find((r) => r.id === id)!;
    expect(await rule()).toMatchObject({ enabled: false, register_key: reg, task_code: task });
    await fails(() => db.query(`SELECT task_block_link_save(NULL::uuid, $1, $2, false, 'Same rule twice') AS j`, [reg, task]));
    await db.query(`SELECT task_block_link_save($1::uuid, NULL, NULL, true, 'Switch it on') AS j`, [id]);
    expect(await rule()).toMatchObject({ enabled: true, rev: 2 });
    await db.query(`SELECT task_block_link_save($1::uuid, NULL, NULL, false, 'Switch it off') AS j`, [id]);
    expect((await rule()).enabled).toBe(false);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'task_block_link' AND entity_id = $1`, [id]);
    expect(audit.rows[0].n).toBe(3);
    await db.query('ROLLBACK');
  });
});
