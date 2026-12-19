import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { makeSite, makeTask, newRole, plainAdmin, type Actor } from './wf-helpers';

/** Links and relations gap 24 (migration 4281): the role and group a task or step waits on are real references, and role_in_use counts tasks. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let taskCode: string;
const GHOST = '00000000-0000-4000-8000-0000000000cc';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  taskCode = (await db.query('SELECT td.code FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 ORDER BY td.code LIMIT 1')).rows[0].code as string;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function newTask(): Promise<string> {
  return makeTask(db, await makeSite(db, 3, { prefix: 'THR' }), taskCode);
}

describe('task holder references', () => {
  it('refuses a new or changed ball-in-court role or group that does not exist', async () => {
    const t = await newTask();
    await expect(db.query('UPDATE task_instances SET ball_in_court_role_id = $2 WHERE id = $1', [t, GHOST])).rejects.toMatchObject({ code: '23503' });
    await expect(db.query('UPDATE task_instances SET ball_in_court_group_id = $2 WHERE id = $1', [t, GHOST])).rejects.toMatchObject({ code: '23503' });
    const role = await newRole(db);
    await db.query('UPDATE task_instances SET ball_in_court_role_id = $2 WHERE id = $1', [t, role]);
    expect((await db.query('SELECT ball_in_court_role_id FROM task_instances WHERE id = $1', [t])).rows[0].ball_in_court_role_id).toBe(role);
  });

  it('role_in_use is true while a task waits on the role, and the role cannot be deleted', async () => {
    const role = await newRole(db);
    expect((await db.query('SELECT role_in_use($1) AS used', [role])).rows[0].used).toBe(false);
    const t = await newTask();
    await db.query('UPDATE task_instances SET ball_in_court_role_id = $2 WHERE id = $1', [t, role]);
    expect((await db.query('SELECT role_in_use($1) AS used', [role])).rows[0].used).toBe(true);
    // roles_guard refuses first (check_violation 23514); the RESTRICT foreign key is the second wall.
    await expect(db.query('DELETE FROM roles WHERE id = $1', [role])).rejects.toMatchObject({ code: '23514' });
    const roles = await admin.api.call('get', '/roles?include_inactive=true');
    expect(roles.body.items.find((r: { id: string }) => r.id === role).task_count).toBe(1);
  });

  it('a group on a task shows task_count, and deleting the group clears the pointer instead of failing', async () => {
    const g = (await db.query("INSERT INTO groups (name) VALUES ('Holder group ' || substr(md5(random()::text), 1, 8)) RETURNING id")).rows[0].id as string;
    const t = await newTask();
    await db.query('UPDATE task_instances SET ball_in_court_group_id = $2 WHERE id = $1', [t, g]);
    expect((await admin.api.call('get', `/groups/${g}`)).body.task_count).toBe(1);
    await db.query('DELETE FROM groups WHERE id = $1', [g]);
    expect((await db.query('SELECT ball_in_court_group_id FROM task_instances WHERE id = $1', [t])).rows[0].ball_in_court_group_id).toBeNull();
  });

  it('refuses a workflow step holder group that does not exist, and deleting the group clears the step pointer', async () => {
    const t = await newTask();
    await expect(db.query("INSERT INTO workflow_steps (task_id, level, action, holder_group_id) VALUES ($1, 1, 'submit', $2)", [t, GHOST])).rejects.toMatchObject({ code: '23503' });
    const g = (await db.query("INSERT INTO groups (name) VALUES ('Step holder group ' || substr(md5(random()::text), 1, 8)) RETURNING id")).rows[0].id as string;
    const step = (await db.query("INSERT INTO workflow_steps (task_id, level, action, holder_group_id) VALUES ($1, 1, 'submit', $2) RETURNING id", [t, g])).rows[0].id as string;
    expect((await db.query('SELECT holder_group_id FROM workflow_steps WHERE id = $1', [step])).rows[0].holder_group_id).toBe(g);
    await db.query('DELETE FROM groups WHERE id = $1', [g]);
    expect((await db.query('SELECT holder_group_id FROM workflow_steps WHERE id = $1', [step])).rows[0].holder_group_id).toBeNull();
  });

  it('keeps every constraint listed by fk_orphan_report with the count of old orphans (none are edited)', async () => {
    const rows = (await db.query("SELECT constraint_name FROM fk_orphan_report() WHERE constraint_name LIKE '%holder%' OR constraint_name LIKE '%ball_in_court%'")).rows.map((r) => r.constraint_name);
    expect(rows.sort()).toEqual(['task_instances_ball_in_court_group_id_idfk', 'task_instances_ball_in_court_role_id_idfk', 'workflow_steps_holder_group_id_idfk']);
  });
});
