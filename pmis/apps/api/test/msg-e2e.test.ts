import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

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

// Opaque public keys and envelopes: the server only ever sees their shape (base64url), never a private key.
const key = (ch: string) => ch.repeat(43) + '=';
const env = (ch: string) => ({ epk: ch.repeat(43) + '=', nonce: ch.repeat(16), wrapped: ch.repeat(63) + '=' });
const CIPHER = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh4';
const e2eOn = () =>
  db.query(`UPDATE settings SET value = '{"enabled": true, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb, updated_at = now() WHERE key = 'connect.features.e2e'`);
const e2eOff = () =>
  db.query(`UPDATE settings SET value = '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb, updated_at = now() WHERE key = 'connect.features.e2e'`);

interface Team { boss: TestUser; emp: TestUser; stranger: TestUser; bossApi: Api; empApi: Api; strangerApi: Api }
async function team(): Promise<Team> {
  const boss = await makeUser(db, { assigned: true });
  const emp = await makeUser(db, { assigned: true });
  const stranger = await makeUser(db, { assigned: true });
  await db.query('UPDATE users SET manager_id = $1 WHERE id = $2', [boss.id, emp.id]);
  return { boss, emp, stranger, bossApi: await loggedIn(app, boss), empApi: await loggedIn(app, emp), strangerApi: await loggedIn(app, stranger) };
}

/** Identity + one active device for a user; returns the device id. */
async function enrol(api: Api, k: string, d: string): Promise<string> {
  const id = await api.call('post', '/messages/e2e/identity', { identity_public_key: key(k) });
  expect(id.status).toBe(201);
  expect(id.body.has_identity).toBe(true);
  const dev = await api.call('post', '/messages/e2e/devices', { device_public_key: key(d), device_signing_public_key: key(`s${d}`.slice(0, 1) + d.slice(1)), certificate: key(`c${d}`.slice(0, 1) + d.slice(1)) });
  expect(dev.status).toBe(201);
  const list = await api.call('get', '/messages/e2e/devices');
  expect(list.body).toHaveLength(1);
  expect(list.body[0].state).toBe('active');
  return dev.body.id as string;
}
const envelopesFor = (a: string, b: string) => ({ [a]: env('e'), [b]: env('f') });

describe('the connect.features.e2e door', () => {
  it('is off by default: every door refuses, and the settings read shows it off', async () => {
    await e2eOff();
    const t = await team();
    const state = await t.empApi.call('get', '/settings/connect-e2e');
    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({ enabled: false, default_for_new_threads: false, allow_plain_threads: true });
    expect(state.body.can_edit).toBe(false);
    expect((await t.empApi.call('post', '/messages/e2e/identity', { identity_public_key: key('A') })).status).toBe(403);
    expect((await t.empApi.call('post', '/messages/e2e/devices', { device_public_key: key('B'), device_signing_public_key: key('C'), certificate: key('D') })).status).toBe(403);
    expect((await t.empApi.call('get', `/messages/e2e/directory?user_ids=${t.boss.id}`)).status).toBe(403);
    const plain = await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Plain', body: 'hello' });
    expect(plain.status).toBe(201);
    expect((await t.empApi.call('post', `/messages/threads/${plain.body.id}/e2e/upgrade`)).status).toBe(403);
    expect((await t.empApi.call('post', '/messages/threads/e2e', { thread_id: '22222222-3333-4444-5555-666666666666', to_user_id: t.boss.id, subject: 'Secret', ciphertext: CIPHER, key_version: 1, envelopes: {} })).status).toBe(403);
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update', async () => {
    await e2eOff();
    const t = await team();
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-e2e');
    expect(cur.status).toBe(200);
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    const bad = await admin.call('put', '/settings/connect-e2e', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag });
    expect(bad.status).toBe(422);
    const noTag = await admin.call('put', '/settings/connect-e2e', { reason: 'No tag', value: { enabled: true } });
    expect(noTag.status).toBe(428);
    const stale = await admin.call('put', '/settings/connect-e2e', { reason: 'Stale', value: { enabled: true } }, { 'If-Match': 'W/"0"' });
    expect(stale.status).toBe(412);
    const plain = await t.empApi.call('put', '/settings/connect-e2e', { reason: 'Not mine', value: { enabled: true } }, { 'If-Match': tag });
    expect(plain.status).toBe(403);
    // Activation gate: E2E may not be switched on with key recovery off, or a lost
    // device would make every encrypted thread unreadable with no way back.
    const noRecovery = await admin.call('put', '/settings/connect-e2e',
      { reason: 'Enable without recovery', value: { enabled: true, recovery_policy: 'off' } }, { 'If-Match': tag });
    expect(noRecovery.status).toBe(422);
    const ok = await admin.call('put', '/settings/connect-e2e', { reason: 'Turn E2E on for the test', value: { enabled: true } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ enabled: true, can_edit: true });
    const enabledTag = ok.headers['etag'] as string;
    const recoveryOffWhileEnabled = await admin.call('put', '/settings/connect-e2e',
      { reason: 'Disable recovery while enabled', value: { recovery_policy: 'off' } }, { 'If-Match': enabledTag });
    expect(recoveryOffWhileEnabled.status).toBe(422);
    // complete delete of the saved settings row: plain user refused, If-Match required,
    // then the off-by-default preset answers again and the row is gone
    expect((await t.empApi.call('delete', '/settings/connect-e2e', { reason: 'Not mine' }, { 'If-Match': enabledTag })).status).toBe(403);
    expect((await admin.call('delete', '/settings/connect-e2e', { reason: 'No tag' })).status).toBe(428);
    const deleted = await admin.call('delete', '/settings/connect-e2e', { reason: 'Remove the saved E2E settings' }, { 'If-Match': enabledTag });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({ enabled: false, default_for_new_threads: false, allow_plain_threads: true, recovery_policy: 'optional' });
    const rows = await db.query(`SELECT count(*)::int AS n FROM settings WHERE key = 'connect.features.e2e'`);
    expect(rows.rows[0].n).toBe(0);
    const after = await admin.call('get', '/settings/connect-e2e');
    expect(after.body).toMatchObject({ enabled: false, updated_by: null });
    // re-seed the row for the suites below, exactly as migration 9631 does
    await db.query(`INSERT INTO settings (key, value, description, updated_at)
      VALUES ('connect.features.e2e', '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb,
        'Connect end-to-end encryption (9631): the door for E2E threads. Changed only through admin_set_e2e_settings.', now())
      ON CONFLICT (key) DO NOTHING`);
    await e2eOff();
  });
});

describe('identity and devices', () => {
  it('creates an identity once, registers a first device active and a second pending until approved, revokes', async () => {
    await e2eOn();
    const t = await team();
    const me = t.empApi;
    expect((await me.call('get', '/messages/e2e/identity')).body).toMatchObject({ has_identity: false });
    const created = await me.call('post', '/messages/e2e/identity', { identity_public_key: key('A') });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ has_identity: true, identity_public_key: key('A'), has_recovery_backup: false });
    expect(created.body.identity_fingerprint).toMatch(/^[0-9a-f]{64}$/);
    // the same key again is a no-op; a different key is refused
    expect((await me.call('post', '/messages/e2e/identity', { identity_public_key: key('A') })).status).toBe(201);
    expect((await me.call('post', '/messages/e2e/identity', { identity_public_key: key('Z') })).status).toBe(422);
    // a private key is never accepted: the shape is strict and the server takes the public key only
    expect((await me.call('post', '/messages/e2e/identity', { identity_public_key: key('A'), private_key: key('P') })).status).toBe(422);
    const d1 = await me.call('post', '/messages/e2e/devices', { device_public_key: key('B'), device_signing_public_key: key('C'), certificate: key('D') });
    expect(d1.status).toBe(201);
    const d2 = await me.call('post', '/messages/e2e/devices', { device_public_key: key('E'), device_signing_public_key: key('F'), certificate: key('G') });
    expect(d2.status).toBe(201);
    const list = await me.call('get', '/messages/e2e/devices');
    expect(list.body.map((d: { state: string }) => d.state)).toEqual(['active', 'pending']);
    expect(JSON.stringify(list.body)).not.toContain(key('B')); // the list carries fingerprints, not the keys
    expect((await me.call('post', `/messages/e2e/devices/${d2.body.id}/approve`)).status).toBe(200);
    expect((await me.call('get', '/messages/e2e/devices')).body.map((d: { state: string }) => d.state)).toEqual(['active', 'active']);
    expect((await me.call('post', `/messages/e2e/devices/${d2.body.id}/revoke`)).status).toBe(200);
    expect((await me.call('get', '/messages/e2e/devices')).body.map((d: { state: string }) => d.state)).toEqual(['active', 'revoked']);
    // revoking again is a no-op; approving a revoked device is refused; another person's device is not mine to touch
    expect((await me.call('post', `/messages/e2e/devices/${d2.body.id}/revoke`)).status).toBe(200);
    expect((await me.call('post', `/messages/e2e/devices/${d2.body.id}/approve`)).status).toBe(422);
    expect((await t.bossApi.call('post', `/messages/e2e/devices/${d1.body.id}/revoke`)).status).toBe(403);
    // the recovery backup is an opaque blob the server stores but cannot read
    expect((await me.call('post', '/messages/e2e/identity/backup', { recovery_backup: key('H') })).status).toBe(200);
    expect((await me.call('get', '/messages/e2e/identity')).body.has_recovery_backup).toBe(true);
    // the restore read returns my own sealed backup and nobody else's
    const fetched = await me.call('get', '/messages/e2e/identity/backup');
    expect(fetched.status).toBe(200);
    expect(fetched.body).toEqual({ has_recovery_backup: true, recovery_backup: key('H') });
    const others = await t.bossApi.call('get', '/messages/e2e/identity/backup');
    expect(others.body).toEqual({ has_recovery_backup: false, recovery_backup: null });
    // directory integrity test + paginated log are admin doors, bound to the settings fingerprint
    const adminUser = await makeAdmin(db); const admin = await loggedIn(app, adminUser); await admin.stepUp(adminUser.password);
    const test = await admin.call('post', '/settings/connect-e2e/test', { reason: 'check the directory' });
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(true);
    expect(test.body.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const log = await admin.call('get', '/settings/connect-e2e/log?limit=2');
    expect(log.status).toBe(200);
    expect(log.body.rows.length).toBeLessThanOrEqual(2);
    expect(JSON.stringify(log.body)).not.toContain(key('A')); // IDs/fingerprints only, never key material
    if (log.body.next_cursor) {
      const page2 = await admin.call('get', `/settings/connect-e2e/log?limit=2&cursor=${log.body.next_cursor}`);
      expect(page2.status).toBe(200);
      expect(page2.body.rows[0]?.id ?? 0).toBeLessThan(log.body.rows[log.body.rows.length - 1].id);
    }
    expect((await me.call('get', '/settings/connect-e2e/log')).status).toBe(403);
    // complete delete wipes identity, backup and devices -- and works after the door is off
    await e2eOff();
    await me.stepUp(t.emp.password);
    const del = await me.call('delete', '/messages/e2e/identity', { reason: 'remove my key material' });
    expect(del.status).toBe(200);
    expect(del.body).toMatchObject({ deleted: true, has_identity: false });
    expect(del.body.devices_deleted).toBeGreaterThanOrEqual(2);
    await e2eOn();
    expect((await me.call('get', '/messages/e2e/identity')).body).toMatchObject({ has_identity: false, has_recovery_backup: false });
    expect((await me.call('get', '/messages/e2e/devices')).body).toEqual([]);
    await e2eOff();
  });

  it('the directory answers for people I share a thread with, and no one else', async () => {
    await e2eOn();
    const t = await team();
    await enrol(t.empApi, 'A', 'B');
    await enrol(t.bossApi, 'I', 'J');
    const plain = await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Plain', body: 'hello' });
    expect(plain.status).toBe(201);
    const dir = await t.empApi.call('get', `/messages/e2e/directory?user_ids=${t.boss.id},${t.emp.id}`);
    expect(dir.status).toBe(200);
    expect(dir.body.users.map((u: { user_id: string }) => u.user_id).sort()).toEqual([t.boss.id, t.emp.id].sort());
    const bossEntry = dir.body.users.find((u: { user_id: string }) => u.user_id === t.boss.id);
    expect(bossEntry.identity_public_key).toBe(key('I'));
    expect(bossEntry.devices).toHaveLength(1);
    expect(bossEntry.devices[0].state).toBe('active');
    // a stranger shares no thread with me: the directory refuses
    expect((await t.empApi.call('get', `/messages/e2e/directory?user_ids=${t.stranger.id}`)).status).toBe(403);
    // a person with no identity is simply absent from the answer
    const dir2 = await t.strangerApi.call('get', `/messages/e2e/directory?user_ids=${t.stranger.id}`);
    expect(dir2.status).toBe(200);
    expect(dir2.body.users).toEqual([]);
    await e2eOff();
  });
});

describe('encrypted threads', () => {
  it('starts encrypted, replies encrypted, stores ciphertext only, and refuses plain replies and strangers', async () => {
    await e2eOn();
    const t = await team();
    const empDev = await enrol(t.empApi, 'A', 'B');
    const bossDev = await enrol(t.bossApi, 'I', 'J');
    const started = await t.empApi.call('post', '/messages/threads/e2e', {
      thread_id: '22222222-3333-4444-5555-666666666666', to_user_id: t.boss.id, subject: 'Secret', ciphertext: CIPHER,
      key_version: 1, envelopes: envelopesFor(empDev, bossDev),
    });
    expect(started.status).toBe(201);
    const id: string = started.body.id;
    expect(started.body).toMatchObject({ e2e: true, original: { body: CIPHER, e2e: true, key_version: 1 } });
    // the stored row holds the ciphertext, never the plaintext
    const stored = await db.query('SELECT body, e2e, key_version FROM messages WHERE thread_id = $1', [id]);
    expect(stored.rows[0]).toEqual({ body: CIPHER, e2e: true, key_version: 1 });
    // the list preview carries no ciphertext
    const list = await t.bossApi.call('get', '/messages/threads');
    expect(list.body.items[0]).toMatchObject({ id, e2e: true, last_message_preview: '' });
    // an encrypted reply works; a plain reply to the encrypted thread is refused
    const r1 = await t.bossApi.call('post', `/messages/threads/${id}/e2e/replies`, { ciphertext: CIPHER, key_version: 1 });
    expect(r1.status).toBe(201);
    expect(r1.body.replies).toHaveLength(1);
    expect(r1.body.replies[0]).toMatchObject({ body: CIPHER, e2e: true, key_version: 1 });
    expect((await t.bossApi.call('post', `/messages/threads/${id}/replies`, { body: 'plain leak' })).status).toBe(403);
    expect((await t.bossApi.call('post', `/messages/threads/${id}/e2e/replies`, { ciphertext: CIPHER, key_version: 99 })).status).toBe(422);
    // a stranger sees nothing: 404 on read, on the encrypted reply, and on the key read
    expect((await t.strangerApi.call('get', `/messages/threads/${id}`)).status).toBe(404);
    expect((await t.strangerApi.call('post', `/messages/threads/${id}/e2e/replies`, { ciphertext: CIPHER, key_version: 1 })).status).toBe(404);
    expect((await t.strangerApi.call('get', `/messages/threads/${id}/e2e/keys`)).status).toBe(404);
    // the channel key read returns envelopes only
    const keys = await t.empApi.call('get', `/messages/threads/${id}/e2e/keys`);
    expect(keys.status).toBe(200);
    expect(keys.body.versions).toHaveLength(1);
    expect(keys.body.versions[0].version).toBe(1);
    expect(Object.keys(keys.body.versions[0].envelopes).sort()).toEqual([empDev, bossDev].sort());
    await e2eOff();
  });

  it('upgrades a plain thread one way, distributes and rotates keys, and refuses bad envelopes', async () => {
    await e2eOn();
    const t = await team();
    const empDev = await enrol(t.empApi, 'A', 'B');
    const bossDev = await enrol(t.bossApi, 'I', 'J');
    const plain = await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Later secret', body: 'hello' });
    expect(plain.status).toBe(201);
    const id: string = plain.body.id;
    expect(plain.body.e2e).toBe(false);
    // an encrypted reply before the upgrade is refused
    expect((await t.empApi.call('post', `/messages/threads/${id}/e2e/replies`, { ciphertext: CIPHER, key_version: 1 })).status).toBe(422);
    const up = await t.empApi.call('post', `/messages/threads/${id}/e2e/upgrade`);
    expect(up.status).toBe(200);
    expect(up.body.e2e).toBe(true);
    // the upgrade is one-way: upgrading again is a no-op, and the plain reply is now refused
    expect((await t.empApi.call('post', `/messages/threads/${id}/e2e/upgrade`)).status).toBe(200);
    expect((await t.empApi.call('post', `/messages/threads/${id}/replies`, { body: 'too late' })).status).toBe(403);
    // version 1 must cover every active device; a partial set or a repeated version is refused
    expect((await t.empApi.call('post', `/messages/threads/${id}/e2e/keys`, { version: 1, envelopes: { [empDev]: env('e') } })).status).toBe(422);
    const dist = await t.empApi.call('post', `/messages/threads/${id}/e2e/keys`, { version: 1, envelopes: envelopesFor(empDev, bossDev) });
    expect(dist.status).toBe(200);
    expect((await t.empApi.call('post', `/messages/threads/${id}/e2e/keys`, { version: 1, envelopes: envelopesFor(empDev, bossDev) })).status).toBe(422);
    // a rotation is a fresh key at the next version; old messages stay under version 1
    const rot = await t.bossApi.call('post', `/messages/threads/${id}/e2e/keys`, { version: 2, envelopes: envelopesFor(empDev, bossDev) });
    expect(rot.status).toBe(200);
    expect((await t.bossApi.call('post', `/messages/threads/${id}/e2e/replies`, { ciphertext: CIPHER, key_version: 2 })).status).toBe(201);
    const full = await t.empApi.call('get', `/messages/threads/${id}`);
    expect(full.body.original).toMatchObject({ body: 'hello', e2e: false, key_version: null });
    expect(full.body.replies[0]).toMatchObject({ body: CIPHER, e2e: true, key_version: 2 });
    // a stranger cannot upgrade or distribute
    expect((await t.strangerApi.call('post', `/messages/threads/${id}/e2e/upgrade`)).status).toBe(404);
    expect((await t.strangerApi.call('post', `/messages/threads/${id}/e2e/keys`, { version: 3, envelopes: envelopesFor(empDev, bossDev) })).status).toBe(404);
    await e2eOff();
  });

  it('refuses the upgrade while a participant has no identity or no active device', async () => {
    await e2eOn();
    const t = await team();
    await enrol(t.empApi, 'A', 'B');
    const plain = await t.empApi.call('post', '/messages/threads', { to_user_id: t.boss.id, subject: 'Too soon', body: 'hello' });
    expect(plain.status).toBe(201);
    const id: string = plain.body.id;
    expect((await t.empApi.call('post', `/messages/threads/${id}/e2e/upgrade`)).status).toBe(422);
    await enrol(t.bossApi, 'I', 'J');
    expect((await t.empApi.call('post', `/messages/threads/${id}/e2e/upgrade`)).status).toBe(200);
    await e2eOff();
  });
});
