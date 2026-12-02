import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, startApp, superDb } from './helpers';

/**
 * Migration 1368: the internal System actor of automatic actions. One users row, made as the 0089 tombstone (disabled, deleted, purged), so it cannot sign in, cannot be
 * restored, holds nothing, and is hidden by every list, picker, search and count that hides deleted users.
 */
let app: NestExpressApplication;
let db: Pg;
let api: Api;
let sys: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const admin = await makeAdmin(db);
  api = await loggedIn(app, admin);
  await api.stepUp(admin.password);
  sys = (await db.query('SELECT system_user_id() AS id')).rows[0].id as string;
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const count = async (sql: string): Promise<number> => Number((await db.query(sql, [sys])).rows[0].n);

describe('the System actor (1368)', () => {
  it('is a disabled, deleted and purged tombstone named System, with no identifier, credential, session, role, group or delegation', async () => {
    const u = (await db.query('SELECT display_name, status::text AS status, deleted_at, purged_at, employee_id, phone, m365_object_id, manager_id, department_id, is_break_glass, totp_secret_enc, email FROM users WHERE id = $1', [sys])).rows[0];
    expect(u).toMatchObject({ display_name: 'System', status: 'disabled', employee_id: null, phone: null, m365_object_id: null, manager_id: null, department_id: null, is_break_glass: false, totp_secret_enc: null });
    expect(u.deleted_at).not.toBeNull();
    expect(u.purged_at).not.toBeNull();
    expect(u.email).toBe(`purged-${sys}@purged.invalid`);
    for (const sql of [
      'SELECT count(*) AS n FROM local_credentials WHERE user_id = $1',
      'SELECT count(*) AS n FROM user_totp WHERE user_id = $1',
      'SELECT count(*) AS n FROM user_recovery_codes WHERE user_id = $1',
      'SELECT count(*) AS n FROM user_sessions WHERE user_id = $1',
      'SELECT count(*) AS n FROM user_role_assignments WHERE user_id = $1',
      'SELECT count(*) AS n FROM group_members WHERE user_id = $1',
      'SELECT count(*) AS n FROM delegations WHERE from_user_id = $1',
    ]) expect(await count(sql)).toBe(0);
  });

  it('is in no list, picker or search of the Users screen, and no count of active users', async () => {
    const has = (body: unknown): boolean => JSON.stringify(body).includes(sys);
    expect(has((await api.call('get', '/users?q=System&limit=200')).body)).toBe(false);
    expect(has((await api.call('get', '/users/deleted?q=System')).body)).toBe(false);
    expect(has((await api.call('get', '/users/picker?q=System')).body)).toBe(false);
    expect(has((await api.call('get', '/search?q=System&types=users')).body)).toBe(false);
    expect(await count(`SELECT count(*) AS n FROM users WHERE id = $1 AND status::text = 'active' AND deleted_at IS NULL`)).toBe(0);
  });

  it('cannot be restored, deleted again or purged again', async () => {
    for (const path of ['restore', 'purge', 'delete']) {
      const r = await api.call('post', `/users/${sys}/${path}`, { reason: 'Try the System actor', confirm_text: 'x' });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
    expect(await count(`SELECT count(*) AS n FROM users WHERE id = $1 AND status::text = 'disabled' AND purged_at IS NOT NULL`)).toBe(1);
  });
});
