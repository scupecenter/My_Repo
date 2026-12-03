import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** FR-4 (migration 1680): the file sources catalogue and the read of one record's stored files. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('file sources', () => {
  it('lists the three seeded sources', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/file-sources');
    expect(r.status).toBe(200);
    const codes = r.body.items.map((x: any) => x.source);
    expect(codes).toEqual(expect.arrayContaining(['document_file', 'snag_photo', 'company_document']));
  });

  it('a rename needs a reason and If-Match, is audited, and an unknown field or source is refused', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const cur = (await api.call('get', '/file-sources')).body.items.find((k: any) => k.source === 'snag_photo');
    const h = { 'If-Match': `"${cur.version}"` };
    expect((await api.call('patch', '/settings/file-sources/snag_photo', { name_en: 'Snag picture' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/file-sources/snag_photo', { reason: 'bad', table_name: 'x' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/file-sources/nope', { reason: 'test no source', name_en: 'Nope' }, h)).status).toBe(404);
    const ok = await api.call('patch', '/settings/file-sources/snag_photo', { reason: 'test rename', name_en: 'Snag picture', name_ar: 'صورة' }, h);
    expect(ok.status).toBe(200);
    expect(ok.body.name_en).toBe('Snag picture');
    expect((await api.call('patch', '/settings/file-sources/snag_photo', { reason: 'test stale', name_en: 'Other' }, h)).status).toBe(412);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'file_source_update'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    await api.call('patch', '/settings/file-sources/snag_photo', { reason: 'test restore', name_en: cur.name_en, name_ar: cur.name_ar }, { 'If-Match': `"${ok.body.version}"` });
  });

  it('a person without the admin right cannot edit', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('patch', '/settings/file-sources/snag_photo', { reason: 'test no right', name_en: 'X1' }, { 'If-Match': '"1"' })).status).toBe(403);
  });

  it('reading the files of a record needs a known kind, a uuid and a record the caller can read', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('get', '/files?kind=nope&id=00000000-0000-4000-8000-000000000001')).status).toBe(422);
    expect((await api.call('get', '/files?kind=document&id=not-a-uuid')).status).toBe(422);
    expect((await api.call('get', '/files?kind=document&id=00000000-0000-4000-8000-000000000001')).status).toBe(404);
  });

  it('files_of never returns a storage key', async () => {
    const r = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'file_sources'`);
    expect(r.rows.length).toBeGreaterThan(0);
    const f = await db.query(`SELECT * FROM files_of('document', '00000000-0000-4000-8000-000000000001'::uuid)`);
    expect(Object.keys(f.fields.map((x: any) => x.name)).length).toBeGreaterThan(0);
    expect(f.fields.map((x: any) => x.name)).not.toContain('storage_key');
  });

  it('2351: register record files are a source of kind register_record, read through a security-invoker view', async () => {
    const r = await db.query(`SELECT owner_kind, source_table, module_key FROM file_sources WHERE source = 'register_record_file'`);
    expect(r.rows[0]).toMatchObject({ owner_kind: 'register_record', source_table: 'register_record_files', module_key: 'registers' });
    const f = await db.query(`SELECT files_of('register_record', '00000000-0000-4000-8000-000000000001'::uuid) AS j`);
    expect(f.rows[0].j).toEqual([]);
    const v = await db.query(`SELECT reloptions FROM pg_class WHERE relname = 'register_record_files'`);
    expect(v.rows[0].reloptions).toContain('security_invoker=true');
  });
});
