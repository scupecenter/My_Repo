import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/** Voice notes (migration 2520, contract 0.15.2520): off by default, the right of the record decides, the audio is immutable, retention is an administrator run. Every test makes its own site. */
type J = Record<string, any>;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => {
  await cfg({ enabled: false, retention_days: null, reason: 'test cleanup' });
  await db.end();
});

/** A webm header with padding: what a browser records, enough for the type check. */
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]), Buffer.alloc(2000, 7)]);
const note = (a: Actor, siteId: string, file: Buffer = WEBM, ms = 4000) =>
  a.api.call('post', '/voice-notes').field('target_type', 'site').field('target_id', siteId).field('duration_ms', String(ms)).attach('file', file, 'note.webm');
const cfg = async (body: J) => {
  const cur = await admin.api.call('get', '/voice-notes/config');
  return admin.api.call('put', '/voice-notes/config', { reason: 'voice test', ...body }, { 'If-Match': String(cur.headers.etag) });
};

describe('voice notes', () => {
  it('are off by default: no note is accepted until Settings switches them on', async () => {
    await cfg({ enabled: false });
    const site = await makeSite(db, 5);
    const list = await admin.api.call('get', `/voice-notes?target_type=site&target_id=${site.id}`);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ enabled: false, items: [] });
    expect((await note(admin, site.id)).status).toBe(403);
    expect((await db.query(`SELECT count(*)::int AS n FROM voice_notes WHERE site_id = $1`, [site.id])).rows[0].n).toBe(0);
  });

  it('an administrator switches them on, a note is recorded, listed, streamed in ranges, typed and withdrawn', async () => {
    expect((await cfg({ enabled: true, max_seconds: 60 })).status).toBe(200);
    const site = await makeSite(db, 5);
    const add = await note(admin, site.id);
    expect(add.status).toBe(201);
    expect(add.body).toMatchObject({ duration_ms: 4000 });
    const id = add.body.id as string;
    const list = await admin.api.call('get', `/voice-notes?target_type=site&target_id=${site.id}`);
    expect(list.body.enabled).toBe(true);
    expect(list.body.can_add).toBe(true);
    expect((list.body.items as J[]).map((i) => i.id)).toEqual([id]);
    const full = await admin.api.call('get', `/voice-notes/${id}/audio`);
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toContain('audio/webm');
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    const part = await admin.api.call('get', `/voice-notes/${id}/audio`, undefined, { Range: 'bytes=0-9' });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-9/${WEBM.length}`);
    expect((await admin.api.call('get', `/voice-notes/${id}/audio`, undefined, { Range: 'bytes=99999-' })).status).toBe(416);
    const tr = await admin.api.call('put', `/voice-notes/${id}/transcript`, { text: 'Gate key is with the guard' });
    expect(tr.status).toBe(200);
    expect(tr.body.transcript).toBe('Gate key is with the guard');
    expect((await admin.api.call('post', `/voice-notes/${id}/withdraw`, { reason: 'x' })).status).toBe(422);
    expect((await admin.api.call('post', `/voice-notes/${id}/withdraw`, { reason: 'Recorded on the wrong site' })).status).toBe(204);
    expect(((await admin.api.call('get', `/voice-notes?target_type=site&target_id=${site.id}`)).body.items as J[]).length).toBe(0);
    expect((await admin.api.call('get', `/voice-notes/${id}/audio`)).status).toBe(404);
    const au = await db.query(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id`, [id]);
    expect(au.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['voice_note_add', 'voice_note_transcript', 'voice_note_withdraw']));
  });

  it('refuses what is not a voice recording, a note that is too long, and one the caller may not add', async () => {
    await cfg({ enabled: true, max_seconds: 60 });
    const site = await makeSite(db, 5);
    expect((await note(admin, site.id, Buffer.from('<?php echo 1; ?>'.padEnd(200, ' ')))).status).toBe(422);
    expect((await note(admin, site.id, WEBM, 61000)).status).toBe(422);
    expect((await note(admin, site.id, WEBM, 100)).status).toBe(422);
    const viewer = await actor(app, db, { grants: [['sites', 'view']], regions: [5] });
    expect((await viewer.api.call('get', `/voice-notes?target_type=site&target_id=${site.id}`)).body.can_add).toBe(false);
    expect((await note(viewer, site.id)).status).toBe(403);
    expect((await db.query(`SELECT count(*)::int AS n FROM voice_notes WHERE site_id = $1`, [site.id])).rows[0].n).toBe(0);
  });

  it('a person outside the region does not see the site, the note or its audio; only the author or an administrator withdraws', async () => {
    await cfg({ enabled: true, max_seconds: 60 });
    const site = await makeSite(db, 5);
    const author = await actor(app, db, { grants: [['sites', 'view'], ['sites', 'edit']], regions: [5] });
    const add = await note(author, site.id);
    expect(add.status).toBe(201);
    const id = add.body.id as string;
    const away = await actor(app, db, { grants: [['sites', 'view'], ['sites', 'edit']], regions: [6] });
    expect([403, 404]).toContain((await away.api.call('get', `/voice-notes?target_type=site&target_id=${site.id}`)).status);
    expect([403, 404]).toContain((await away.api.call('get', `/voice-notes/${id}/audio`)).status);
    const peer = await actor(app, db, { grants: [['sites', 'view'], ['sites', 'edit']], regions: [5] });
    expect((await peer.api.call('get', `/voice-notes/${id}/audio`)).status).toBe(200);
    expect((await peer.api.call('post', `/voice-notes/${id}/withdraw`, { reason: 'not mine to remove' })).status).toBe(403);
    expect((await author.api.call('post', `/voice-notes/${id}/withdraw`, { reason: 'my own note' })).status).toBe(204);
  });

  it('the app role has no direct access to the table, and the audio of a note cannot be changed', async () => {
    await cfg({ enabled: true, max_seconds: 60 });
    const site = await makeSite(db, 5);
    const add = await note(admin, site.id);
    const id = add.body.id as string;
    await expect(db.query(`UPDATE voice_notes SET storage_key = 'other', sha256 = 'x' WHERE id = $1`, [id])).rejects.toThrow();
    const grants = await db.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE table_name = 'voice_notes' AND grantee = 'pmis_app'`);
    expect(grants.rows[0].n).toBe(0);
  });

  it('the retention run is refused while retention is empty, and takes only notes older than the setting', async () => {
    await cfg({ enabled: true, retention_days: null });
    expect((await admin.api.call('post', '/admin/voice-notes/purge', { reason: 'retention run' })).status).toBe(422);
    const site = await makeSite(db, 5);
    const old = (await note(admin, site.id)).body.id as string;
    const fresh = (await note(admin, site.id)).body.id as string;
    await db.query(`ALTER TABLE voice_notes DISABLE TRIGGER USER`);
    try { await db.query(`UPDATE voice_notes SET created_at = now() - interval '400 days' WHERE id = $1`, [old]); } finally { await db.query(`ALTER TABLE voice_notes ENABLE TRIGGER USER`); }
    expect((await cfg({ retention_days: 365 })).status).toBe(200);
    const run = await admin.api.call('post', '/admin/voice-notes/purge', { reason: 'retention run' });
    expect(run.status).toBe(200);
    expect(run.body.purged).toBeGreaterThanOrEqual(1);
    expect((await admin.api.call('get', `/voice-notes/${old}/audio`)).status).toBe(404);
    expect((await admin.api.call('get', `/voice-notes/${fresh}/audio`)).status).toBe(200);
    const nobody = await actor(app, db, { grants: [['sites', 'view']] });
    expect(((await nobody.api.call('post', '/admin/voice-notes/purge', { reason: 'not allowed' })).status)).toBe(403);
  });
});
