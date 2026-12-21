import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, Api, loggedIn, makeUser, startApp, superDb, TestUser } from './helpers';

/**
 * Gap 34: a delegation limited to modules, end to end against a real database: scope full with module_codes is stored as every action on each
 * module, reads back as module_codes, and gives the delegate the grants. A partial delegation with module_codes is refused.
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

describe('delegation limited to modules against the database (gap 34)', () => {
  it('scope full with module_codes is created, reads back as modules and gives the delegate every action on them', async () => {
    const { api } = await adminApi(app, db);
    const { user: to, api: toApi } = await person();
    const res = await api.call('post', '/delegations', {
      to_user_id: to.id, scope: 'full', module_codes: ['sites', 'reports'], valid_from: ago(), valid_to: inDays(30), reason: 'Runs the sites desk',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ scope: 'full', rights: [], state: 'active' });
    expect([...(res.body.module_codes as string[])].sort()).toEqual(['reports', 'sites']);
    expect(await db.query("SELECT 1 FROM audit_log WHERE action = 'delegation_created' AND entity_id = $1", [res.body.id]).then((r) => r.rowCount)).toBe(1);

    const me = await toApi.call('get', '/me');
    const grants = (me.body.effective.grants as { module_key: string; action: string }[]).map((g) => `${g.module_key}.${g.action}`);
    for (const g of ['sites.view', 'sites.create', 'sites.edit', 'sites.delete', 'sites.approve', 'sites.export', 'sites.import', 'sites.download_documents', 'sites.view_audit', 'sites.administer', 'reports.view', 'reports.administer']) {
      expect(grants).toContain(g);
    }
    // the read-back of the stored grant set is the same shape as a hand-made one: still scope full, still modules
    const list = await api.call('get', '/delegations?state=all&limit=200');
    expect(list.status).toBe(200);
    const again = (list.body.items as { id: string; module_codes: string[]; rights: string[] }[]).find((d) => d.id === res.body.id)!;
    expect([...again.module_codes].sort()).toEqual(['reports', 'sites']);
    expect(again.rights).toEqual([]);
  });

  it('a partial delegation with module_codes is refused, and an unknown module is named', async () => {
    const { api } = await adminApi(app, db);
    const { user: to } = await person();
    const partial = await api.call('post', '/delegations', {
      to_user_id: to.id, scope: 'partial', rights: ['users.edit'], module_codes: ['sites'], valid_from: ago(), reason: 'Not both',
    });
    expect(partial.status).toBe(422);
    expect(JSON.stringify(partial.body)).toContain('/module_codes');
    const unknown = await api.call('post', '/delegations', {
      to_user_id: to.id, scope: 'full', module_codes: ['no_such_module'], valid_from: ago(), reason: 'Bad module',
    });
    expect(unknown.status).toBe(422);
    expect(JSON.stringify(unknown.body)).toContain('unknown_module');
  });
});
