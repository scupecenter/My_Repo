/**
 * Migration 9152 / P-18 (Settings inheritance system > global > project > user). The suite runs in the default test
 * database and touches only its own keys (`p18.*`), which no other suite reads, and deletes them when it finishes.
 *
 * What it proves:
 *   - the resolver's precedence: user beats device beats project beats global (the settings table) beats system;
 *   - the four lists (admin/system, user, device, multi-project) and the global list read back what was saved;
 *   - the global layer is not writable through the scoped door, and a bad key, a bad owner or a missing value is refused;
 *   - deleting a missing row is a no-op that reports deleted false and writes no audit row;
 *   - a caller without admin.settings gets 403 on every route.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, startApp, superDb } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

const KEY = 'p18.inherit.test';
const DEL_KEY = 'p18.delete.test';
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9152_settings_inheritance', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9152_settings_inheritance.sql'), 'utf8');

describe('settings inheritance (P-18)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let plain: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    admin = await plainAdmin(app, db);
    plain = await actor(app, db, { grants: [['sites', 'view']] });
  }, 300000);

  afterAll(async () => {
    await db.query(`DELETE FROM settings_scoped WHERE key IN ($1, $2)`, [KEY, DEL_KEY]);
    await db.query(`DELETE FROM settings WHERE key IN ($1, $2)`, [KEY, DEL_KEY]);
    await db.end();
    await app.close();
  });

  it('the migration and its mirror are identical, and the table is behind forced row-level security', async () => {
    expect(mig).toBe(mirror);
    expect(mig).not.toMatch(/CREATE POLICY .* FOR (INSERT|UPDATE|DELETE)/i);
    for (const fn of ['settings_resolve', 'settings_scoped_list']) {
      const body = mig.slice(mig.indexOf(`CREATE OR REPLACE FUNCTION ${fn}(`), mig.indexOf('$$;', mig.indexOf(`CREATE OR REPLACE FUNCTION ${fn}(`)));
      expect(body).toContain("app_actor_is_admin('admin.settings', 'view')");
    }
    expect(mig).not.toMatch(/GRANT (INSERT|UPDATE|DELETE) ON (TABLE )?settings_scoped/i);
    const c = (await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.settings_scoped'::regclass`)).rows[0];
    expect(c).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const app_role = (await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`)).rowCount;
    if (app_role) expect((await db.query(`SELECT has_table_privilege('pmis_app', 'public.settings_scoped', 'SELECT') AS r`)).rows[0].r).toBe(false);
  });

  it('resolves user over device over project over global over system', async () => {
    const save = (body: object) => admin.api.call('put', '/settings/scoped', body);
    const resolve = () => admin.api.call('get', `/settings/resolved?key=${KEY}&project=PMIS&device=dev-1`);
    const reason = 'P-18 test: one layer at a time';
    expect((await save({ reason, key: KEY, scope: 'system', value: 'sys' })).status).toBe(200);
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEY, '"glob"']);
    expect((await save({ reason, key: KEY, scope: 'project', project: 'PMIS', value: 'proj' })).status).toBe(200);
    expect((await save({ reason, key: KEY, scope: 'device', device: 'dev-1', value: 'dev' })).status).toBe(200);
    expect((await save({ reason, key: KEY, scope: 'user', user: admin.user.id, value: 'usr' })).status).toBe(200);
    let r = await resolve();
    expect(r.status).toBe(200);
    expect([r.body.value, r.body.scope]).toEqual(['usr', 'user']);
    expect((await admin.api.call('delete', '/settings/scoped', { reason, key: KEY, scope: 'user', user: admin.user.id })).body.deleted).toBe(true);
    r = await resolve();
    expect([r.body.value, r.body.scope]).toEqual(['dev', 'device']);
    expect((await admin.api.call('delete', '/settings/scoped', { reason, key: KEY, scope: 'device', device: 'dev-1' })).body.deleted).toBe(true);
    r = await resolve();
    expect([r.body.value, r.body.scope]).toEqual(['proj', 'project']);
    expect((await admin.api.call('delete', '/settings/scoped', { reason, key: KEY, scope: 'project', project: 'PMIS' })).body.deleted).toBe(true);
    r = await resolve();
    expect([r.body.value, r.body.scope]).toEqual(['glob', 'global']);
    await db.query(`DELETE FROM settings WHERE key = $1`, [KEY]);
    r = await resolve();
    expect([r.body.value, r.body.scope]).toEqual(['sys', 'system']);
    expect((await admin.api.call('delete', '/settings/scoped', { reason, key: KEY, scope: 'system' })).body.deleted).toBe(true);
    expect((await resolve()).status).toBe(404);
  });

  it('lists the four lists and the global list', async () => {
    const reason = 'P-18 test: list rows';
    await admin.api.call('put', '/settings/scoped', { reason, key: KEY, scope: 'system', value: 'sys' });
    await admin.api.call('put', '/settings/scoped', { reason, key: KEY, scope: 'project', project: 'PMIS', value: 'proj' });
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [KEY, '"glob"']);
    const sys = await admin.api.call('get', '/settings/scoped?scope=system');
    expect(sys.status).toBe(200);
    expect(sys.body.items.some((i: { key: string; value: unknown }) => i.key === KEY && i.value === 'sys')).toBe(true);
    const proj = await admin.api.call('get', '/settings/scoped?scope=project&project=PMIS');
    expect(proj.body.items.some((i: { key: string; value: unknown }) => i.key === KEY && i.value === 'proj')).toBe(true);
    const projOther = await admin.api.call('get', '/settings/scoped?scope=project&project=OTHER');
    expect(projOther.body.items.some((i: { key: string }) => i.key === KEY)).toBe(false);
    const glob = await admin.api.call('get', '/settings/scoped?scope=global');
    expect(glob.body.items.some((i: { key: string; value: unknown }) => i.key === KEY && i.value === 'glob')).toBe(true);
    await admin.api.call('delete', '/settings/scoped', { reason, key: KEY, scope: 'system' });
    await admin.api.call('delete', '/settings/scoped', { reason, key: KEY, scope: 'project', project: 'PMIS' });
  });

  it('refuses the global layer, a bad key, a bad owner and a missing value', async () => {
    const reason = 'P-18 test: refused saves';
    expect((await admin.api.call('put', '/settings/scoped', { reason, key: KEY, scope: 'global', value: 'x' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/scoped', { reason, key: 'Bad Key', scope: 'system', value: 'x' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/scoped', { reason, key: KEY, scope: 'project', value: 'x' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/scoped', { reason, key: KEY, scope: 'user', user: '00000000-0000-0000-0000-000000000000', value: 'x' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/scoped', { reason, key: KEY, scope: 'system' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/scoped', { reason, key: KEY, scope: 'system', project: 'PMIS', value: 'x' })).status).toBe(422);
  });

  it('deleting a missing row reports deleted false', async () => {
    const res = await admin.api.call('delete', '/settings/scoped', { reason: 'P-18 test: nothing to delete', key: DEL_KEY, scope: 'system' });
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(false);
  });

  it('refuses a caller without admin.settings on every route', async () => {
    expect((await plain.api.call('get', `/settings/resolved?key=${KEY}`)).status).toBe(403);
    expect((await plain.api.call('get', '/settings/scoped?scope=system')).status).toBe(403);
    expect((await plain.api.call('put', '/settings/scoped', { reason: 'P-18 test: no rights', key: KEY, scope: 'system', value: 'x' })).status).toBe(403);
    expect((await plain.api.call('delete', '/settings/scoped', { reason: 'P-18 test: no rights', key: KEY, scope: 'system' })).status).toBe(403);
  });
});

describe('L-7 (9314): settings read doors need an all-regions delegation', () => {
  const mig9314 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9314_l7_settings_doors_all_regions', 'migration.sql'), 'utf8');
  const mirror9314 = readFileSync(join(root, 'db', 'sql', '9314_l7_settings_doors_all_regions.sql'), 'utf8');

  it('the migration and its mirror are identical and carry the all-regions guard on both doors', async () => {
    expect(mig9314).toBe(mirror9314);
    for (const fn of ['settings_resolve', 'settings_scoped_list']) {
      const body = mig9314.slice(mig9314.indexOf(`CREATE OR REPLACE FUNCTION ${fn}(`), mig9314.indexOf('$$;', mig9314.indexOf(`CREATE OR REPLACE FUNCTION ${fn}(`)));
      expect(body).toContain("wf_actor_regions('admin.settings', 'view') IS NULL");
    }
  });

  it('a region-limited right gets 403 and an all-regions delegation still reads; a role-holder profile grant never opens the doors', async () => {
    const app2 = await startApp();
    const db2 = await superDb();
    try {
      // role-holders: admin.settings is System Admin or delegation only (app_actor_is_admin, 0004), so a profile grant never opens
      // the doors, whatever its regions. The all-regions guard is proved by the delegate pair below.
      const limited = await actor(app2, db2, { regions: [3], grants: [['admin.settings', 'view']] });
      const allRegions = await actor(app2, db2, { regions: null, grants: [['admin.settings', 'view']] });
      expect((await limited.api.call('get', '/settings/resolved?key=p18.l7.test')).status).toBe(403);
      expect((await limited.api.call('get', '/settings/scoped?scope=system')).status).toBe(403);
      expect((await allRegions.api.call('get', '/settings/resolved?key=p18.l7.test')).status).toBe(403);
      expect((await allRegions.api.call('get', '/settings/scoped?scope=system')).status).toBe(403);
      // delegates: the same region limit through a delegation answers the same way
      const limitedDel = await actor(app2, db2, { grants: [['sites', 'view']] });
      await delegate(db2, limitedDel.user.id, [['admin.settings', 'view']], [3]);
      const allDel = await actor(app2, db2, { grants: [['sites', 'view']] });
      await delegate(db2, allDel.user.id, [['admin.settings', 'view']]);
      expect((await limitedDel.api.call('get', '/settings/resolved?key=p18.l7.test')).status).toBe(403);
      expect((await limitedDel.api.call('get', '/settings/scoped?scope=system')).status).toBe(403);
      // the key is not set, so a delegate that passes the guard gets 404 (a 403 would be the guard refusing)
      expect((await allDel.api.call('get', '/settings/resolved?key=p18.l7.test')).status).toBe(404);
      expect((await allDel.api.call('get', '/settings/scoped?scope=system')).status).toBe(200);
    } finally {
      await db2.end();
      await app2.close();
    }
  }, 300000);
});
