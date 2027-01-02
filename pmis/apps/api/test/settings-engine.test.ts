/**
 * Migration 9640: the settings engine over the central registry. Proves the mirror is identical, a registered
 * key resolves to its registry default, the one write door writes the global layer (and refuses an unregistered
 * key, a disallowed scope and a value breaking the declared rule), where-used/defaults are generated from the
 * registry, and a caller without admin.settings gets 403.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

const KEY = 'registry.test.engine';
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9640_settings_engine', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9640_settings_engine.sql'), 'utf8');

describe('settings engine (9640)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let plain: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
    plain = await actor(app, db, { grants: [['sites', 'view']] });
    await db.query(
      `INSERT INTO settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, scopes, validation, editor, consumers)
       VALUES ($1, 'registry_test', 'int', '7'::jsonb, 'admin_save_setting', '/settings/engine-test', 'Engine test key', 'test',
               ARRAY['system','global','project'], '{"min":1,"max":10}'::jsonb,
               '{"control":"number","section":"engine-test"}'::jsonb,
               '[{"surface":"dashboard","route":"/dashboard","en":"Dashboard","ar":null},{"surface":"mobile","route":null,"en":"Mobile","ar":null}]'::jsonb)
       ON CONFLICT (key) DO NOTHING`,
      [KEY],
    );
  }, 300000);

  afterAll(async () => {
    await db.query(`DELETE FROM settings WHERE key = $1`, [KEY]);
    await db.query(`DELETE FROM settings_scoped WHERE key = $1`, [KEY]);
    await db.query(`DELETE FROM settings_registry WHERE key = $1`, [KEY]);
    await db.end();
    await app.close();
  });

  it('migration and mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('a registered key resolves to its registry default through the one read door', async () => {
    const r = await admin.api.call('get', `/settings/resolved?key=${KEY}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ key: KEY, found: true, value: 7, scope: 'default' });
  });

  it('the one write door writes the global layer, validated and audited', async () => {
    const bad = await admin.api.call('put', '/settings/engine/value', { key: KEY, scope: 'global', value: 99, reason: 'engine test' });
    expect(bad.status).toBe(422);
    const disallowed = await admin.api.call('put', '/settings/engine/value', { key: KEY, scope: 'user', user: admin.user.id, value: 3, reason: 'engine test' });
    expect(disallowed.status).toBe(422);
    const unregistered = await admin.api.call('put', '/settings/engine/value', { key: 'registry.test.nope', scope: 'global', value: 3, reason: 'engine test' });
    expect(unregistered.status).toBe(422);
    const ok = await admin.api.call('put', '/settings/engine/value', { key: KEY, scope: 'global', value: 9, reason: 'engine test' });
    expect(ok.status).toBe(200);
    const resolved = await admin.api.call('get', `/settings/resolved?key=${KEY}`);
    expect(resolved.body).toMatchObject({ value: 9, scope: 'global' });
    const audit = (await db.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'setting_update'`, [KEY])).rowCount;
    expect(audit).toBeGreaterThanOrEqual(1);
    const defaults = await admin.api.call('get', '/settings/engine/defaults');
    const row = defaults.body.items.find((i: { key: string }) => i.key === KEY);
    expect(row).toMatchObject({ shipped: 7, current: 9, changed: true, source: 'registry', section: 'engine-test' });
    const del = await admin.api.call('delete', '/settings/engine/value', { key: KEY, scope: 'global', reason: 'engine test' });
    expect(del.status).toBe(200);
    const back = await admin.api.call('get', `/settings/resolved?key=${KEY}`);
    expect(back.body).toMatchObject({ value: 7, scope: 'default' });
  });

  it('where-used and search are generated from the registry', async () => {
    const w = await admin.api.call('get', '/settings/engine/where-used');
    const row = w.body.items.find((i: { key: string }) => i.key === KEY);
    expect(row.consumers.map((c: { surface: string }) => c.surface)).toEqual(['dashboard', 'mobile']);
    const s = await admin.api.call('get', '/settings/engine/search?q=engine');
    expect(s.body.items.some((i: { key: string }) => i.key === KEY)).toBe(true);
  });

  it('the key matrix declares one definition, owner, default, consumers and rollback per key', async () => {
    const mig99960 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '99960_settings_key_matrix', 'migration.sql'), 'utf8');
    const mirror99960 = readFileSync(join(root, 'db', 'sql', '99960_settings_key_matrix.sql'), 'utf8');
    expect(mig99960).toBe(mirror99960);
    const m = await admin.api.call('get', '/settings/engine/matrix');
    expect(m.status).toBe(200);
    expect(m.body.summary.total).toBe(m.body.items.length);
    expect(m.body.summary.domains).toBe(m.body.domains.length);
    expect(m.body.summary.missing_owner).toEqual([]);
    const row = m.body.items.find((i: { key: string }) => i.key === KEY);
    expect(row).toMatchObject({ domain: 'registry_test', definitions: 1, owner_door: 'admin_save_setting', default: 7, complete: true });
    expect(row.consumers.map((c: { surface: string }) => c.surface)).toEqual(['dashboard', 'mobile']);
    expect(row.rollback).toMatchObject({ method: 'delete_layer', door: 'admin_delete_setting', endpoint: 'POST /settings/engine/rollback' });
    const save = await admin.api.call('put', '/settings/engine/value', { key: KEY, scope: 'global', value: 9, reason: 'matrix rollback test' });
    expect(save.status).toBe(200);
    const rb = await admin.api.call('post', '/settings/engine/rollback', { key: KEY, scope: 'global', reason: 'matrix rollback test' });
    expect(rb.status).toBe(200);
    expect(rb.body).toMatchObject({ rolled_back: true, falls_back_to: 'next_layer_then_registry_default' });
    const back = await admin.api.call('get', `/settings/resolved?key=${KEY}`);
    expect(back.body).toMatchObject({ value: 7, scope: 'default' });
  });

  it('a caller without admin.settings gets 403', async () => {
    expect((await plain.api.call('get', '/settings/engine/where-used')).status).toBe(403);
    expect((await plain.api.call('get', '/settings/engine/defaults')).status).toBe(403);
    expect((await plain.api.call('get', '/settings/engine/matrix')).status).toBe(403);
    expect((await plain.api.call('post', '/settings/engine/rollback', { key: KEY, scope: 'global', reason: 'engine test' })).status).toBe(403);
    expect((await plain.api.call('put', '/settings/engine/value', { key: KEY, scope: 'global', value: 3, reason: 'engine test' })).status).toBe(403);
  });

  it('settings_changed event is declared off by default and never fails a write', async () => {
    const reg = await db.query(`SELECT default_value FROM settings_registry WHERE key = 'automation.settings_changed'`);
    expect(reg.rows[0].default_value).toMatchObject({ enabled: false });
    const emit = await db.query(`SELECT settings_changed_emit($1, 'global', 'update') AS r`, [KEY]);
    expect(emit.rows[0].r).toMatchObject({ status: 'skipped', reason: 'off' });
  });
});
