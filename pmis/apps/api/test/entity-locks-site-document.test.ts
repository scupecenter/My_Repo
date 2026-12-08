import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 1470 (ENG-10): locks of sites (record and column) and of document slots, off by default. Region 6 belongs to this suite.
 * Settings: System Admin only, reason and If-Match; while a kind is off no lock is taken and nothing is enforced; locks already taken apply again when it is switched on.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let editor: Actor;
const R = 6;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  editor = await actor(app, db, { level: 'entry', regions: [R], grants: [['sites', 'view'], ['sites', 'edit']] });
});
afterAll(async () => {
  await db.query(`DELETE FROM settings WHERE key IN ('locks.site.enabled', 'locks.document.enabled')`).catch(() => undefined);
  await app?.close();
  await db?.end();
});

const setKind = async (kind: 'site' | 'document', enabled: boolean) => {
  const cur = await admin.api.call('get', '/settings/entity-locks');
  const v = (cur.body as Record<string, { version: number }>)[kind]!.version;
  return admin.api.call('put', `/settings/entity-locks/${kind}`, { enabled, reason: 'ENG-10 test' }, { 'If-Match': `"${v}"` });
};

describe('ENG-10: the two switches', () => {
  it('both kinds are off by default; only a System Admin reads or changes them', async () => {
    const g = await admin.api.call('get', '/settings/entity-locks');
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ site: { enabled: false }, document: { enabled: false } });
    expect((await editor.api.call('get', '/settings/entity-locks')).status).toBe(403);
    expect((await editor.api.call('put', '/settings/entity-locks/site', { enabled: true, reason: 'No right' }, { 'If-Match': '"0"' })).status).toBe(403);
  });

  it('a change needs a reason and the current version, and is audited', async () => {
    expect((await admin.api.call('put', '/settings/entity-locks/site', { enabled: true, reason: 'x' }, { 'If-Match': '"0"' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/entity-locks/site', { enabled: true, reason: 'ENG-10 test' }, { 'If-Match': '"9"' })).status).toBe(412);
    const on = await setKind('site', true);
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, version: 1 });
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_id = 'locks.site.enabled' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.action).toBe('entity_lock_setting_update');
    expect((await setKind('site', true)).status).toBe(409);
    expect((await setKind('site', false)).status).toBe(200);
  });
});

describe('ENG-10: the switch readers need an actor (1470)', () => {
  it('ent_lock_enabled and ent_lock_settings_json refuse a call with no actor; ent_lock_check reads the switch itself and answers a no-session writer', async () => {
    for (const q of [`SELECT ent_lock_enabled('site')`, `SELECT ent_lock_settings_json()`]) {
      await db.query('BEGIN');
      try {
        await beginAs(db, null);
        await expect(db.query(q)).rejects.toMatchObject({ code: '42501' });
      } finally {
        await db.query('ROLLBACK');
      }
    }
    await db.query('BEGIN');
    try {
      await beginAs(db, null);
      await db.query(`SELECT ent_lock_check('site', NULL, NULL)`);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('ENG-10: a locked site', () => {
  it('cannot be locked while the kind is off; once on, a lock refuses the writers for a non-admin and the list says so', async () => {
    const site = await makeSite(db, R, { prefix: 'ENG10' });
    expect((await admin.api.call('post', `/entity-locks/site/${site.id}`, { reason: 'Frozen for audit' })).status).toBe(409);
    expect((await setKind('site', true)).status).toBe(200);
    const lock = await admin.api.call('post', `/entity-locks/site/${site.id}`, { reason: 'Frozen for audit' });
    expect(lock.status).toBe(200);
    const list = await admin.api.call('get', '/entity-locks?kind=site');
    expect((list.body as { enabled: { site: boolean }; records: { target_id: string; label: string }[] }).enabled.site).toBe(true);
    expect((list.body as { records: { target_id: string; label: string }[] }).records.some((r) => r.target_id === site.id && r.label === site.code)).toBe(true);
    const detail = await editor.api.call('get', `/sites/${site.id}`);
    const edit = await editor.api.call('patch', `/sites/${site.id}`, { custom: { site_note: 'x' }, reason: 'try it' }, { 'If-Match': String(detail.headers.etag) });
    expect(edit.status).toBe(403);
    expect(JSON.stringify(edit.body)).toMatch(/register_locked/);
    // switched off again: nothing is enforced (the edit now reaches its own checks), and the lock stays recorded
    expect((await setKind('site', false)).status).toBe(200);
    const after = await editor.api.call('patch', `/sites/${site.id}`, { custom: { site_note: 'x' }, reason: 'try it' }, { 'If-Match': String(detail.headers.etag) });
    expect(JSON.stringify(after.body)).not.toMatch(/register_locked/);
    expect((await db.query(`SELECT 1 FROM entity_locks WHERE target_kind = 'site' AND target_id = $1 AND unlocked_at IS NULL`, [site.id])).rowCount).toBe(1);
    expect((await setKind('site', true)).status).toBe(200);
    expect((await admin.api.call('delete', `/entity-locks/site/${site.id}`, { reason: 'Audit finished' })).status).toBe(200);
    expect((await setKind('site', false)).status).toBe(200);
  });

  it('a site column lock refuses a patch that names the column; a non-admin cannot lock', async () => {
    expect((await setKind('site', true)).status).toBe(200);
    const site = await makeSite(db, R, { prefix: 'ENG10C' });
    expect([401, 403]).toContain((await editor.api.call('post', `/entity-locks/site/${site.id}`, { reason: 'Not allowed' })).status);
    const col = await admin.api.call('post', '/entity-locks/columns/site/site_note', { reason: 'Frozen column' });
    expect(col.status).toBe(200);
    const detail = await editor.api.call('get', `/sites/${site.id}`);
    const edit = await editor.api.call('patch', `/sites/${site.id}`, { custom: { site_note: 'x' }, reason: 'try it' }, { 'If-Match': String(detail.headers.etag) });
    expect(JSON.stringify(edit.body)).toMatch(/register_locked/);
    expect((await admin.api.call('delete', '/entity-locks/columns/site/site_note', { reason: 'Done' })).status).toBe(200);
    expect((await setKind('site', false)).status).toBe(200);
  });
});

describe('item 22: the list of all locks', () => {
  it('lists an open site lock for a System Admin and refuses a non-admin', async () => {
    expect((await setKind('site', true)).status).toBe(200);
    const site = await makeSite(db, R, { prefix: 'ENG22A' });
    expect((await admin.api.call('post', `/entity-locks/site/${site.id}`, { reason: 'Listed lock' })).status).toBe(200);
    const all = await admin.api.call('get', '/entity-locks/overview');
    expect(all.status).toBe(200);
    expect(JSON.stringify(all.body)).toMatch(/Listed lock/);
    expect(JSON.stringify(all.body)).toMatch(/"source":"entity"/);
    expect([401, 403]).toContain((await editor.api.call('get', '/entity-locks/overview')).status);
    expect((await admin.api.call('delete', `/entity-locks/site/${site.id}`, { reason: 'Done' })).status).toBe(200);
    expect((await setKind('site', false)).status).toBe(200);
  });
});
