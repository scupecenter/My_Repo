import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/** C5-16 (migration 10563, contract 0.15.10563): save pasted name lists as templates, per person. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('Paste templates', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/paste-templates')).status).toBe(401);
  });
  it('saves a list under a name, lists it back, replaces it on the same name, and deletes it', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('get', '/paste-templates')).body).toEqual([]);
    const saved = await a.api.call('post', '/paste-templates', { kind: 'site', name: 'Weekly sites', names: ['Alpha', 'Beta'] });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ kind: 'site', name: 'Weekly sites', names: ['Alpha', 'Beta'], version: 0 });
    const again = await a.api.call('post', '/paste-templates', { kind: 'site', name: 'Weekly sites', names: ['Gamma'] });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id: saved.body.id, names: ['Gamma'], version: 1 });
    const list = await a.api.call('get', '/paste-templates');
    expect(list.body).toHaveLength(1);
    expect((await b.api.call('get', '/paste-templates')).body).toEqual([]); // templates are per person
    const removed = await a.api.call('delete', `/paste-templates/${saved.body.id}`);
    expect(removed.status).toBe(200);
    expect((await a.api.call('get', '/paste-templates')).body).toEqual([]);
    expect((await a.api.call('delete', `/paste-templates/${saved.body.id}`)).status).toBe(404);
  });
  it('refuses a bad kind, an empty name, an empty list and more than 500 names', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('post', '/paste-templates', { kind: 'place', name: 'x', names: ['A'] })).status).toBe(422);
    expect((await a.api.call('post', '/paste-templates', { kind: 'site', name: '  ', names: ['A'] })).status).toBe(422);
    expect((await a.api.call('post', '/paste-templates', { kind: 'site', name: 'x', names: [] })).status).toBe(422);
    expect((await a.api.call('post', '/paste-templates', { kind: 'site', name: 'x', names: Array.from({ length: 501 }, (_, i) => `N${i}`) })).status).toBe(422);
  });
  it('refuses the 21st template (at most 20 per person), and frees a slot after a delete', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) {
      const r = await a.api.call('post', '/paste-templates', { kind: 'user', name: `T${i}`, names: ['One'] });
      expect(r.status).toBe(200);
      ids.push(r.body.id);
    }
    expect((await a.api.call('post', '/paste-templates', { kind: 'user', name: 'T20', names: ['One'] })).status).toBe(422);
    expect((await a.api.call('delete', `/paste-templates/${ids[0]}`)).status).toBe(200);
    expect((await a.api.call('post', '/paste-templates', { kind: 'user', name: 'T20', names: ['One'] })).status).toBe(200);
  });
});
