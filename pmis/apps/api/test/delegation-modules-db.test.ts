import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, Api, loggedIn, makeUser, startApp, superDb, TestUser } from './helpers';

/**
 * Gap 34 (no migration): a full delegation limited to modules, end to end against the database.
 *   - idm_delegate accepts the grant set of every action on each module (stored as grants, is_full stays false);
 *   - the delegate's /me carries the module grants;
 *   - the delegation reads back as scope full with its module_codes;
 *   - a non-admin passes it on only where deleg_covers covers every grant: the same modules pass, a wider set is refused.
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

const inDays = (n: number): string => new Date(Date.now() + n * 86400_000).toISOString();
const ago = (): string => new Date(Date.now() - 60_000).toISOString();

async function person(): Promise<{ user: TestUser; api: Api }> {
  const user = await makeUser(db, { assigned: true });
  const api = await loggedIn(app, user);
  await api.stepUp(user.password);
  return { user, api };
}

describe('a full delegation limited to modules (gap 34)', () => {
  it('stores every action on the named modules as grants and reads them back; the delegate gets them', async () => {
    const { api } = await adminApi(app, db);
    const { user: to, api: toApi } = await person();
    const res = await api.call('post', '/delegations', {
      to_user_id: to.id, scope: 'full', module_codes: ['warehouse', 'sites'], valid_from: ago(), valid_to: inDays(30), reason: 'The sites and warehouse desks',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ scope: 'full', rights: [], module_codes: ['sites', 'warehouse'], region_codes: [], state: 'active' });

    // idm_delegate accepted the grant set: 12 actions x 2 modules, stored as grants, not is_full
    const stored = await db.query(`SELECT count(*)::int AS n FROM delegation_grants WHERE delegation_id = $1`, [res.body.id]);
    expect(stored.rows[0]!.n).toBe(28); // 2 modules x 14 actions (comment and recommend included since 12310)
    const head = await db.query(`SELECT is_full FROM delegations WHERE id = $1`, [res.body.id]);
    expect(head.rows[0]!.is_full).toBe(false);

    // the delegate holds the grants, for every region
    const me = await toApi.call('get', '/me');
    expect(me.body.effective.grants).toEqual(expect.arrayContaining([
      { module_key: 'sites', action: 'view', region_ids: 'all' },
      { module_key: 'sites', action: 'administer', region_ids: 'all' },
      { module_key: 'warehouse', action: 'import', region_ids: 'all' },
    ]));
  });

  it('a partial delegation still cannot name modules (422 invalid)', async () => {
    const { api } = await adminApi(app, db);
    const { user: to } = await person();
    const res = await api.call('post', '/delegations', {
      to_user_id: to.id, scope: 'partial', rights: ['users.edit'], module_codes: ['sites'], valid_from: ago(), reason: 'not this shape',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(JSON.stringify(res.body)).toContain('/module_codes');
  });

  it('a non-admin passes the modules on only as far as deleg_covers covers every grant', async () => {
    const { api } = await adminApi(app, db);
    const { user: middle, api: mApi } = await person();
    const grant = await api.call('post', '/delegations', {
      to_user_id: middle.id, scope: 'full', module_codes: ['sites'], valid_from: ago(), valid_to: inDays(10), allow_redelegate: true, reason: 'may pass on the sites desk',
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);

    const { user: end } = await person();
    const base = { to_user_id: end.id, scope: 'full', valid_from: ago(), valid_to: inDays(5), reason: 'passing it on' };
    const ok = await mApi.call('post', '/delegations', { ...base, module_codes: ['sites'] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ scope: 'full', module_codes: ['sites'], from_user: { id: middle.id } });

    for (const wider of [{ module_codes: ['sites', 'warehouse'] }, { module_codes: ['warehouse'] }]) {
      const r = await mApi.call('post', '/delegations', { ...base, ...wider });
      expect(r.status, JSON.stringify(wider)).toBe(403);
    }
  });
});
