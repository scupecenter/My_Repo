import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin } from './wf-helpers';
import { jsonDiff } from '../src/settings/config-versions.service';

/** U-11 (0.15.3952, migration 3952): the shared draft, publish, archive and restore contract. */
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

const base = (kind: string, key: string) => `/settings/config-versions/${kind}/${key}`;

describe('U-11 config versions', () => {
  it('diffs two JSON values by path', () => {
    expect(jsonDiff({ a: 1, b: [1, 2], c: { d: 1 } }, { a: 2, b: [1], c: { d: 1, e: 2 } })).toEqual([
      { path: '/a', change: 'changed', before: 1, after: 2 },
      { path: '/b/1', change: 'removed', before: 2 },
      { path: '/c/e', change: 'added', after: 2 },
    ]);
  });

  it('runs draft, publish, a second draft, publish (archives the first) and restore, with If-Match on the head', async () => {
    const admin = await plainAdmin(app, db);
    const key = `k${Date.now().toString(36)}`;
    const p = base('probe_kind', key);
    const none = await admin.api.call('get', p);
    expect(none.body.head_version).toBe(0);
    const d1 = await admin.api.call('put', `${p}/draft`, { payload: { a: 1 }, reason: 'first draft' }, { 'If-Match': '"0"' });
    expect(d1.status).toBe(200);
    expect(d1.body).toMatchObject({ version: 1, state: 'draft', head_version: 1 });
    expect((await admin.api.call('put', `${p}/draft`, { payload: { a: 1 }, reason: 'stale write' }, { 'If-Match': '"0"' })).status).toBe(412);
    expect((await admin.api.call('put', `${p}/draft`, { payload: { a: 1 }, reason: 'no header' })).status).toBe(428);
    expect((await admin.api.call('post', `${p}/publish`, { reason: 'go live' }, { 'If-Match': '"1"' })).status).toBe(200);
    const d2 = await admin.api.call('put', `${p}/draft`, { payload: { a: 2 }, reason: 'second draft' }, { 'If-Match': '"1"' });
    expect(d2.body).toMatchObject({ version: 2, state: 'draft' });
    const pub = await admin.api.call('post', `${p}/publish`, { reason: 'go live again' }, { 'If-Match': '"2"' });
    expect(pub.body).toMatchObject({ version: 2, state: 'published', archived_version: 1 });
    const list = await admin.api.call('get', p);
    expect((list.body.items as { version: number; state: string }[]).map((v) => `${v.version}:${v.state}`)).toEqual(['2:published', '1:archived']);
    const diff = await admin.api.call('get', `${p}/diff?from=1&to=2`);
    expect(diff.body.changes).toEqual([{ path: '/a', change: 'changed', before: 1, after: 2 }]);
    const res = await admin.api.call('post', `${p}/restore`, { version: 1, reason: 'back to one' }, { 'If-Match': '"2"' });
    expect(res.body).toMatchObject({ version: 3, state: 'draft', from_version: 1 });
    const v3 = await admin.api.call('get', `${p}/versions/3`);
    expect(v3.body.payload).toEqual({ a: 1 });
    expect((await admin.api.call('post', `${p}/discard`, { reason: 'not needed' }, { 'If-Match': '"3"' })).body.state).toBe('archived');
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'config_version' AND entity_id LIKE $1 ORDER BY id`, [`probe_kind/${key}/%`]);
    expect(audit.rows.map((r) => r.action)).toEqual(['config_version_draft', 'config_version_publish', 'config_version_draft', 'config_version_publish', 'config_version_restore', 'config_version_discard']);
  });

  it('never edits a published or archived version, and validates names and bodies', async () => {
    const admin = await plainAdmin(app, db);
    const key = `m${Date.now().toString(36)}`;
    const p = base('probe_kind', key);
    await admin.api.call('put', `${p}/draft`, { payload: { a: 1 }, reason: 'draft one' }, { 'If-Match': '"0"' });
    await admin.api.call('post', `${p}/publish`, { reason: 'publish one' }, { 'If-Match': '"1"' });
    await expect(db.query(`UPDATE config_versions SET payload = '{}' WHERE kind = 'probe_kind' AND key = $1 AND version = 1`, [key])).rejects.toThrow(/cannot be edited/);
    expect((await admin.api.call('post', `${p}/publish`, { reason: 'no draft' }, { 'If-Match': '"1"' })).status).toBe(404);
    expect((await admin.api.call('put', `${p}/draft`, { payload: [1], reason: 'not an object' }, { 'If-Match': '"1"' })).status).toBe(422);
    expect((await admin.api.call('put', `${p}/draft`, { payload: {}, reason: 'ab' }, { 'If-Match': '"1"' })).status).toBe(422);
    expect((await admin.api.call('put', `${base('BadKind', key)}/draft`, { payload: {}, reason: 'bad kind' }, { 'If-Match': '"0"' })).status).toBe(422);
    expect((await admin.api.call('get', `${p}/versions/99`)).status).toBe(404);
    const cat = await admin.api.call('get', '/settings/config-versions?kind=probe_kind');
    expect((cat.body.items as { key: string; published_version: number }[]).find((i) => i.key === key)?.published_version).toBe(1);
  });

  it('refuses a caller without admin.settings', async () => {
    const reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [6], modules: null });
    expect((await reader.api.call('get', '/settings/config-versions')).status).toBe(403);
    expect((await reader.api.call('put', `${base('probe_kind', 'x1')}/draft`, { payload: {}, reason: 'a reason' }, { 'If-Match': '"0"' })).status).toBe(403);
  });
});
