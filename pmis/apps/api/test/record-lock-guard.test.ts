import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * FR-6 step 3 (migration 1116), db-security: the guard trigger and the lock functions. This must pass before the switch `locks.records` is ever turned on.
 * A real write through the API (PATCH /sites/{id} with a custom value: site_save_custom updates the sites row) is refused only while the switch is on, the record
 * is locked, the kind is not excluded and the writer is not a System Admin. A System Admin and a system job (no signed-in actor) are never refused.
 */
const R = 6;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let editor: Actor;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  editor = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [R], modules: null });
});
afterAll(async () => {
  await setSwitch(false, []);
  await db.end();
  await app.close();
});

async function setSwitch(enabled: boolean, excluded: string[]): Promise<void> {
  const cur = await admin.api.call('get', '/settings/record-locks');
  const r = await admin.api.call('put', '/settings/record-locks', { reason: 'guard test', enabled, excluded_kinds: excluded }, { 'If-Match': cur.headers.etag });
  expect(r.status).toBe(200);
}
const patch = async (who: Actor, siteId: string, value: boolean) => {
  const got = await who.api.call('get', `/sites/${siteId}`);
  return who.api.call('patch', `/sites/${siteId}`, { custom: { near_airport: value } }, { 'If-Match': String(got.headers.etag) });
};
const lock = (siteId: string, locked: boolean) => admin.api.call('put', `/entities/site/${siteId}/lock`, { locked, reason: 'guard test' });

describe('record lock guard', () => {
  it('refuses nothing while the switch is off, even for a locked record', async () => {
    const s = await makeSite(db, R);
    await setSwitch(true, []);
    expect((await lock(s.id, true)).status).toBe(200);
    await setSwitch(false, []);
    expect((await patch(editor, s.id, true)).status).toBe(200);
    await setSwitch(true, []);
    expect((await lock(s.id, false)).status).toBe(200);
  });

  it('refuses a non-admin writer of a locked record with register_locked while the switch is on, and nobody else', async () => {
    const s = await makeSite(db, R);
    const other = await makeSite(db, R);
    await setSwitch(true, []);
    expect((await patch(editor, s.id, true)).status).toBe(200);
    expect((await lock(s.id, true)).status).toBe(200);
    const refused = await patch(editor, s.id, false);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toMatch(/register_locked/);
    expect((await patch(editor, other.id, true)).status).toBe(200); // another record is untouched
    expect((await patch(admin, s.id, false)).status).toBe(200); // a System Admin is exempt
    const direct = await db.query(`UPDATE sites SET updated_at = now() WHERE id = $1`, [s.id]); // a system job (no signed-in actor) is exempt
    expect(direct.rowCount).toBe(1);
    expect((await lock(s.id, false)).status).toBe(200);
    expect((await patch(editor, s.id, true)).status).toBe(200);
  });

  it('does not refuse a kind that is left out in Settings', async () => {
    const s = await makeSite(db, R);
    await setSwitch(true, []);
    expect((await lock(s.id, true)).status).toBe(200);
    await setSwitch(true, ['site']);
    expect((await patch(editor, s.id, true)).status).toBe(200);
    await setSwitch(true, []);
    expect((await patch(editor, s.id, false)).status).toBe(403);
    expect((await lock(s.id, false)).status).toBe(200);
  });

  it('keeps the lock functions and the table behind the System Admin: no direct grant, no lock by anyone else, a reason is required, an audit row is written', async () => {
    const s = await makeSite(db, R);
    await setSwitch(true, []);
    expect((await editor.api.call('put', `/entities/site/${s.id}/lock`, { locked: true, reason: 'Not allowed' })).status).toBe(403);
    expect((await admin.api.call('put', `/entities/site/${s.id}/lock`, { locked: true, reason: 'x' })).status).toBe(422);
    expect((await lock(s.id, true)).status).toBe(200);
    expect((await lock(s.id, true)).status).toBe(409);
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'site' AND entity_id = $1 AND action IN ('record_lock', 'record_unlock') ORDER BY id`, [s.id]);
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual(['record_lock']);
    expect((await lock(s.id, false)).status).toBe(200);
    const grants = await db.query(`SELECT has_table_privilege('pmis_app', 'record_locks', 'SELECT') AS r, has_table_privilege('pmis_app', 'record_locks', 'INSERT') AS i, has_table_privilege('pmis_app', 'record_locks', 'UPDATE') AS u, has_table_privilege('pmis_app', 'record_locks', 'DELETE') AS d`);
    expect(grants.rows[0]).toEqual({ r: false, i: false, u: false, d: false });
    const kinds = await admin.api.call('get', '/settings/record-locks');
    expect(kinds.body.kinds).not.toContain('user');
    expect((await admin.api.call('put', `/entities/user/${s.id}/lock`, { locked: true, reason: 'No users' })).status).toBe(404);
  });
});
