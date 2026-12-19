import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** UX-13 phase 2 (migration 1401): per-user, per-screen table preferences on the server. */
const TAG = randomBytes(3).toString('hex');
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
const screen = (s: string): string => `t-${s}-${TAG}`;

describe('table preferences (1401)', () => {
  it('saves, lists and replaces one screen; an empty object removes it; each user sees only their own', async () => {
    const ann = await actor(app, db, { grants: [] });
    const ben = await actor(app, db, { grants: [] });
    const s = screen('sites');
    const prefs = { order: ['code', 'name'], hidden: ['scenario'], widths: { code: 120 }, density: 'compact' };
    expect((await ann.api.call('put', `/me/table-prefs/${s}`, { prefs })).body).toEqual({ screen: s, prefs });
    expect((await ann.api.call('get', '/me/table-prefs')).body.prefs[s]).toEqual(prefs);
    expect((await ben.api.call('get', '/me/table-prefs')).body.prefs[s]).toBeUndefined();
    const next = { density: 'comfortable' };
    await ann.api.call('put', `/me/table-prefs/${s}`, { prefs: next });
    expect((await ann.api.call('get', '/me/table-prefs')).body.prefs[s]).toEqual(next);
    expect((await ann.api.call('put', `/me/table-prefs/${s}`, { prefs: {} })).body).toEqual({ screen: s, prefs: null });
    expect((await ann.api.call('get', '/me/table-prefs')).body.prefs[s]).toBeUndefined();
  });

  it('refuses preferences over 16 kB and a body that is not an object', async () => {
    const ann = await actor(app, db, { grants: [] });
    const big = { blob: 'x'.repeat(17000) };
    expect((await ann.api.call('put', `/me/table-prefs/${screen('big')}`, { prefs: big })).status).toBe(422);
    expect((await ann.api.call('put', `/me/table-prefs/${screen('bad')}`, { prefs: ['a'] })).status).toBe(422);
    expect((await ann.api.call('put', `/me/table-prefs/${screen('bad')}`, { prefs: { a: 1 }, extra: 1 })).status).toBe(422);
  });

  it('import is idempotent and the server copy wins; empty or malformed screens are skipped', async () => {
    const ann = await actor(app, db, { grants: [] });
    const kept = screen('kept');
    const fresh = screen('fresh');
    await ann.api.call('put', `/me/table-prefs/${kept}`, { prefs: { density: 'compact' } });
    const body = { prefs: { [kept]: { density: 'comfortable' }, [fresh]: { hidden: ['a'] }, [screen('empty')]: {} } };
    const first = await ann.api.call('post', '/me/table-prefs/import', body);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ imported: 1, skipped: 2 });
    expect(first.body.prefs[kept]).toEqual({ density: 'compact' });
    expect(first.body.prefs[fresh]).toEqual({ hidden: ['a'] });
    const again = await ann.api.call('post', '/me/table-prefs/import', body);
    expect(again.body).toMatchObject({ imported: 0, skipped: 3 });
  });

  it('keeps the rows under forced row level security', async () => {
    const r = await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'user_table_prefs'`);
    expect(r.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });
});
