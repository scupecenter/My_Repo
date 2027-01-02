import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeUser, startApp, superDb } from './helpers';

/**
 * UX-13 phases 1-3 (migrations 1400-1402): the per-user browser-storage tables on the server.
 * Proves: the import is idempotent and never overwrites a value the server already holds (the server copy wins), an empty value removes,
 * and one user can never read or write another user's rows (RLS, definer functions run as the caller).
 */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await app.close(); await db.end(); });

describe('UX-13 phase 1: dashboard card notes', () => {
  it('saves, reads and removes the caller\'s own note; import is idempotent and the server copy wins', async () => {
    const api = await loggedIn(app, await makeUser(db, { assigned: true }));
    expect((await api.call('put', '/me/dashboard-card-notes/goals', { text: 'first' })).status).toBe(200);
    let r = await api.call('get', '/me/dashboard-card-notes');
    expect(r.body.notes.goals.text).toBe('first');
    // import with a different value for a card the server already holds: the server copy wins
    r = await api.call('post', '/me/dashboard-card-notes/import', { notes: { goals: { text: 'from browser' }, counters: { text: 'only here' } } });
    expect(r.status).toBe(201);
    r = await api.call('get', '/me/dashboard-card-notes');
    expect(r.body.notes.goals.text).toBe('first');
    expect(r.body.notes.counters.text).toBe('only here');
    // a repeated import changes nothing
    r = await api.call('post', '/me/dashboard-card-notes/import', { notes: { goals: { text: 'again' }, counters: { text: 'again' } } });
    expect(r.status).toBe(201);
    r = await api.call('get', '/me/dashboard-card-notes');
    expect(r.body.notes.goals.text).toBe('first');
    expect(r.body.notes.counters.text).toBe('only here');
    // an empty text removes the note
    expect((await api.call('put', '/me/dashboard-card-notes/goals', { text: '' })).status).toBe(200);
    r = await api.call('get', '/me/dashboard-card-notes');
    expect(r.body.notes.goals).toBeUndefined();
  });
  it('one user never sees another user\'s notes', async () => {
    const a = await loggedIn(app, await makeUser(db, { assigned: true }));
    const b = await loggedIn(app, await makeUser(db, { assigned: true }));
    await a.call('put', '/me/dashboard-card-notes/goals', { text: 'a only' });
    const r = await b.call('get', '/me/dashboard-card-notes');
    expect(r.body.notes.goals).toBeUndefined();
  });
});

describe('UX-13 phase 2: table preferences', () => {
  it('saves per screen; import adds only the screens the server lacks, never overwrites, repeats as a no-op', async () => {
    const api = await loggedIn(app, await makeUser(db, { assigned: true }));
    expect((await api.call('put', '/me/table-prefs/sites', { prefs: { order: ['a', 'b'], width: { a: 90 } } })).status).toBe(200);
    let r = await api.call('post', '/me/table-prefs/import', { prefs: { sites: { order: ['z'] }, 'logs.audit': { order: ['x'] } } });
    expect(r.status).toBe(201);
    r = await api.call('get', '/me/table-prefs');
    expect(r.body.prefs.sites.order).toEqual(['a', 'b']); // server copy wins
    expect(r.body.prefs['logs.audit'].order).toEqual(['x']); // a screen the server lacked is taken
    r = await api.call('post', '/me/table-prefs/import', { prefs: { sites: { order: ['z'] }, 'logs.audit': { order: ['y'] } } });
    r = await api.call('get', '/me/table-prefs');
    expect(r.body.prefs.sites.order).toEqual(['a', 'b']);
    expect(r.body.prefs['logs.audit'].order).toEqual(['x']);
    expect((await api.call('put', '/me/table-prefs/sites', { prefs: {} })).status).toBe(200); // empty removes
    r = await api.call('get', '/me/table-prefs');
    expect(r.body.prefs.sites).toBeUndefined();
  });
  it('one user never sees another user\'s table prefs', async () => {
    const a = await loggedIn(app, await makeUser(db, { assigned: true }));
    const b = await loggedIn(app, await makeUser(db, { assigned: true }));
    await a.call('put', '/me/table-prefs/sites', { prefs: { order: ['a'] } });
    const r = await b.call('get', '/me/table-prefs');
    expect(r.body.prefs.sites).toBeUndefined();
  });
});

describe('UX-13 phase 3: record memory and recent filters', () => {
  it('saves per kind; import adds only the kinds the server lacks, never overwrites, repeats as a no-op', async () => {
    const api = await loggedIn(app, await makeUser(db, { assigned: true }));
    const rec = { pins: [{ kind: 'site', id: 's1', code: 'S-1', name: 'One', path: '/sites/s1' }], recent: [], seen: {} };
    expect((await api.call('put', '/me/memory/records', { data: rec })).status).toBe(200);
    let r = await api.call('post', '/me/memory/import', { data: { records: { pins: [], recent: [], seen: { x: 'y' } }, 'recent_filters.sites': [{ q: 'a' }] } });
    expect(r.status).toBe(201);
    r = await api.call('get', '/me/memory');
    expect(r.body.data.records.pins).toHaveLength(1); // server copy wins
    expect(r.body.data['recent_filters.sites']).toEqual([{ q: 'a' }]); // a kind the server lacked is taken
    r = await api.call('post', '/me/memory/import', { data: { 'recent_filters.sites': [{ q: 'b' }] } });
    r = await api.call('get', '/me/memory');
    expect(r.body.data['recent_filters.sites']).toEqual([{ q: 'a' }]);
    expect((await api.call('put', '/me/memory/records', { data: {} })).status).toBe(200); // empty removes
    r = await api.call('get', '/me/memory');
    expect(r.body.data.records).toBeUndefined();
  });
  it('one user never sees another user\'s memory', async () => {
    const a = await loggedIn(app, await makeUser(db, { assigned: true }));
    const b = await loggedIn(app, await makeUser(db, { assigned: true }));
    await a.call('put', '/me/memory/recent_filters.sites', { data: [{ q: 'a' }] });
    const r = await b.call('get', '/me/memory');
    expect(r.body.data['recent_filters.sites']).toBeUndefined();
  });
});
