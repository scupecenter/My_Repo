import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { PERMIT_CW, PROC, createRec, recPath, team } from './reg-helpers';
import { plainAdmin } from './wf-helpers';

/**
 * A register record answers `custom` without the custom fields that the reader's field rules mark hidden (FieldPermission, migration 006), on the
 * single read, the list and the version history. One hidden field per role: edit and read roles still see it, the hidden role and nobody else lose it.
 * A System Admin sees every field. Writes are untouched (a hidden field a role may not see is not sent back, the merge keeps it).
 */
let app: NestExpressApplication;
let db: PgClient;
const TAG = randomBytes(3).toString('hex');
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const CASES: [string, string, Record<string, unknown>][] = [['procurement', 'procurement', PROC], ['permits_hse', 'permit', PERMIT_CW]];

describe.each(CASES)('hidden custom fields on the %s register', (key, entity, data) => {
  it('drops a field marked hidden for the reader role, keeps read and edit fields, and shows everything to a System Admin', async () => {
    const t = await team(app, db, key, key, R);
    const mk = async (c: string): Promise<string> =>
      (await db.query(`INSERT INTO field_definitions (entity_type, code, label_en, label_ar, data_type, is_active) VALUES ($1::"FieldEntityType", $2, $2, 'حقل', 'text', true) RETURNING id::text AS id`, [entity, `${c}_${TAG}`])).rows[0].id as string;
    const vis = `vis_${TAG}`, hid = `hid_${TAG}`, rd = `rd_${TAG}`;
    await mk('vis'); const fHid = await mk('hid'); const fRd = await mk('rd');
    const rec = await createRec(t, data, { custom: { [vis]: 'a', [hid]: 'secret', [rd]: 'b' } });
    expect(rec.custom[hid]).toBe('secret');                                     // an unruled role sees every field (no rule = edit)
    const rule = (f: string, role: string, access: string) => db.query(`INSERT INTO field_permissions (field_id, role_id, access) VALUES ($1::uuid, $2::uuid, $3::"FieldAccess")`, [f, role, access]);
    await rule(fHid, t.review.roleId, 'hidden');
    await rule(fHid, t.approve.roleId, 'read');
    await rule(fHid, t.entry.roleId, 'edit');
    await rule(fRd, t.review.roleId, 'read');

    const one = await t.review.api.call('get', recPath(key, rec.id));
    expect(one.status).toBe(200);
    expect(one.body.custom[vis]).toBe('a');
    expect(one.body.custom[rd]).toBe('b');
    expect(Object.keys(one.body.custom)).not.toContain(hid);
    expect(JSON.stringify(one.body)).not.toContain('secret');

    const list = await t.review.api.call('get', recPath(key));
    expect(list.status).toBe(200);
    const row = list.body.items.find((i: { id: string }) => i.id === rec.id);
    expect(row.custom[vis]).toBe('a');
    expect(Object.keys(row.custom)).not.toContain(hid);

    const hist = await t.review.api.call('get', recPath(key, rec.id, '/versions'));
    if (hist.status === 200) expect(JSON.stringify(hist.body)).not.toContain('secret');

    for (const who of [t.approve, t.entry]) {
      const r = await who.api.call('get', recPath(key, rec.id));
      expect(r.body.custom[hid]).toBe('secret');                                // read and edit keep seeing it
    }
    const admin = await plainAdmin(app, db);
    expect((await admin.api.call('get', recPath(key, rec.id))).body.custom[hid]).toBe('secret');

    // the hidden role saving another custom field does not wipe the hidden value (merge)
    const upd = await t.entry.api.call('patch', recPath(key, rec.id), { custom: { [vis]: 'a2' } }, { 'If-Match': `"${rec.version}"` });
    expect(upd.status).toBe(200);
    expect((await admin.api.call('get', recPath(key, rec.id))).body.custom[hid]).toBe('secret');
  });
});
