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
  it('saves per kind; import inserts a kind the server lacks and merges per entry otherwise (server entries win), repeats as a no-op', async () => {
    const api = await loggedIn(app, await makeUser(db, { assigned: true }));
    const pin1 = { kind: 'site', id: 's1', code: 'S-1', name: 'One', path: '/sites/s1' };
    const pin2 = { kind: 'site', id: 's2', code: 'S-2', name: 'Two', path: '/sites/s2' };
    expect((await api.call('put', '/me/memory/records', { data: { pins: [pin1], recent: [], seen: { s1: 'sig-live' } } })).status).toBe(200);
    // import confirmed legacy data after the server already holds the kind: entries merge, the server's own entries win
    let r = await api.call('post', '/me/memory/import', { data: { records: { pins: [pin2, { ...pin1, name: 'stale name' }], recent: [pin2], seen: { s1: 'sig-old', s2: 'sig-2' } }, 'recent_filters.sites': [{ q: 'a' }] } });
    expect(r.status).toBe(201);
    r = await api.call('get', '/me/memory');
    expect(r.body.data.records.pins).toEqual([pin1, pin2]); // server entry first and untouched, the missing legacy pin appended
    expect(r.body.data.records.recent).toEqual([pin2]);
    expect(r.body.data.records.seen).toEqual({ s1: 'sig-live', s2: 'sig-2' }); // per key the server copy wins
    expect(r.body.data['recent_filters.sites']).toEqual([{ q: 'a' }]); // a kind the server lacked is taken
    r = await api.call('post', '/me/memory/import', { data: { 'recent_filters.sites': [{ q: 'a' }, { q: 'b' }] } });
    r = await api.call('get', '/me/memory');
    expect(r.body.data['recent_filters.sites']).toEqual([{ q: 'a' }, { q: 'b' }]); // only the missing entry is added
    r = await api.call('post', '/me/memory/import', { data: { 'recent_filters.sites': [{ q: 'b' }, { q: 'a' }], records: { pins: [pin2, pin1], recent: [pin2], seen: { s1: 'sig-live', s2: 'sig-2' } } } });
    r = await api.call('get', '/me/memory');
    expect(r.body.data['recent_filters.sites']).toEqual([{ q: 'a' }, { q: 'b' }]); // repeated import changes nothing
    expect(r.body.data.records.pins).toEqual([pin1, pin2]);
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
