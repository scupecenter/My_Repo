import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, startApp, superDb } from './helpers';
import { newRole, plainAdmin, type Actor } from './wf-helpers';

/** Links and relations gap 38 (migration 4282): the staff registry visibility entries name real users, roles or groups, and role_in_use counts them. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const GHOST = '00000000-0000-4000-8000-0000000000dd';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const insert = (kind: string, ref: string) => db.query("INSERT INTO staff_registry_visibility_entries (field, mode, kind, ref_id, ord) VALUES ('email', 'allow', $1, $2, 0)", [kind, ref]);

describe('staff registry visibility references', () => {
  it('refuses an entry that names no existing user, role or group', async () => {
    for (const kind of ['user', 'role', 'group']) await expect(insert(kind, GHOST)).rejects.toMatchObject({ code: '23503' });
    const group = (await db.query("INSERT INTO groups (name) VALUES ('Vis group ' || substr(md5(random()::text), 1, 8)) RETURNING id")).rows[0].id as string;
    await expect(insert('role', group)).rejects.toMatchObject({ code: '23503' });
    await insert('group', group);
    await db.query("DELETE FROM staff_registry_visibility_entries WHERE kind = 'group' AND ref_id = $1", [group]);
  });

  it('role_in_use is true while an entry names the role, and the role shows staff_visibility_count', async () => {
    const role = await newRole(db);
    expect((await db.query('SELECT role_in_use($1) AS used', [role])).rows[0].used).toBe(false);
    await insert('role', role);
    expect((await db.query('SELECT role_in_use($1) AS used', [role])).rows[0].used).toBe(true);
    const roles = await admin.api.call('get', '/roles?include_inactive=true');
    expect(roles.body.items.find((r: { id: string }) => r.id === role).staff_visibility_count).toBe(1);
    await db.query("DELETE FROM staff_registry_visibility_entries WHERE kind = 'role' AND ref_id = $1", [role]);
    expect((await db.query('SELECT role_in_use($1) AS used', [role])).rows[0].used).toBe(false);
  });

  it('accepts a user entry for a live user', async () => {
    const u = await makeUser(db, { assigned: false });
    await insert('user', u.id);
    expect((await db.query("SELECT 1 FROM staff_registry_visibility_entries WHERE kind = 'user' AND ref_id = $1", [u.id])).rows).toHaveLength(1);
    await db.query("DELETE FROM staff_registry_visibility_entries WHERE kind = 'user' AND ref_id = $1", [u.id]);
  });
});
