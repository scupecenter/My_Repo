import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, makeUser, startApp, superDb } from './helpers';

/**
 * Permanent delete and the staff registry (admin features plan, point 17). The registry is keyed by the employee ID and its rows are never deleted. A purge releases
 * the ID of the account, so the registry row stays and no longer points at the purged tombstone; a new account created with the same ID is the person the same row
 * points at. Only this suite uses the row it makes (an ID of its own, 9500 to 9999 like the registry suite, skipped when an account holds it).
 */
let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const linked = async (employeeId: string): Promise<{ id: string; display_name: string } | null> => {
  const r = await db.query("SELECT public.people_staff_json($1) -> 'linked_user' AS lu", [employeeId]);
  return (r.rows[0]?.lu as { id: string; display_name: string } | null) ?? null;
};

describe('permanent delete and the staff registry', () => {
  it('keeps the registry row, unlinks the purged account and links the new account with the same employee ID', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    await api.stepUp(admin.password);
    const target = await makeUser(db, { assigned: true });

    // a registry row for the employee ID of the account (the registry has no link column: the ID is the key)
    const phone = `+218 91 ${target.employeeId.slice(0, 3)} ${target.employeeId.padStart(4, '0')}`;
    await db.query(
      `INSERT INTO staff_registry (employee_id, name_en, name_ar, email, phone, position, team, region, status)
       VALUES ($1, $2, $3, $4, $5, 'Engineer', 'none', 'Tripoli', 'active') ON CONFLICT DO NOTHING`,
      [target.employeeId, `Purge Rebind ${target.employeeId}`, `إعادة ربط ${target.employeeId}`, `rebind.${target.employeeId}@example.com`, phone],
    );
    expect(await linked(target.employeeId)).toMatchObject({ id: target.id });

    const etag = (await api.call('get', `/users/${target.id}`)).headers['etag']!;
    expect((await api.call('post', `/users/${target.id}/delete`, { reason: 'Left the company' }, { 'If-Match': etag })).status).toBe(200);
    expect((await api.call('post', `/users/${target.id}/purge`, { reason: 'Account closed for good', confirm_text: target.employeeId })).status).toBe(200);

    // the row is still there and no longer points at the tombstone
    expect((await db.query('SELECT 1 FROM staff_registry WHERE employee_id = $1', [target.employeeId])).rowCount).toBe(1);
    expect(await linked(target.employeeId)).toBeNull();

    // the same employee ID on a new account: the same row now points at the new account
    const created = await api.call('post', '/users', {
      display_name: 'Newcomer', email: `newcomer.${target.employeeId}@example.test`, employee_id: target.employeeId, phone: target.phone, reason: 'rehire',
    });
    expect(created.status).toBe(201);
    const again = await linked(target.employeeId);
    expect(again).toMatchObject({ id: created.body.user.id });
    expect(again?.id).not.toBe(target.id);
  });
});
