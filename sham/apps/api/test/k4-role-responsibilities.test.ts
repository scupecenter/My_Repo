import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** K-4 (DAY1-18): the one-click grant (N-045, migration 10600) and the responsibilities of a role. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

async function makeProfile(tag: string, grants: [string, string][]): Promise<string> {
  const code = `K4_${tag}_${Date.now().toString(36).toUpperCase()}`;
  const r = await db.query('INSERT INTO permission_profiles (code, name_en) VALUES ($1, $1) RETURNING id', [code]);
  const id = r.rows[0].id as string;
  for (const [m, a] of grants) {
    await db.query('INSERT INTO permission_grants (profile_id, module_key, action) VALUES ($1, $2, $3::"PermissionAction")', [id, m, a]);
  }
  return id;
}

describe('one-click grant', () => {
  it('is off by default; turning it on grants View in one click and marks the request granted', async () => {
    const requester = await actor(app, db, { grants: [['sites', 'view']] });
    const made = await requester.api.call('post', '/access-requests', { area: '/reports/costs', module_key: 'reports' });
    expect(made.status).toBe(201);
    const profileId = await makeProfile('GRANT', [['sites', 'edit']]);
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await api.stepUp(admin.password)).status).toBe(200);

    const s = await api.call('get', '/settings/one-click-grant');
    expect(s.status).toBe(200);
    expect(s.body.enabled).toBe(false);

    const off = await api.call('post', `/access-requests/${made.body.id}/grant`, { profile_id: profileId, reason: 'grant view for the report' });
    expect(off.status).toBe(422);

    const on = await api.call('put', '/settings/one-click-grant', { enabled: true, notify_requester: true, reason: 'one-click grant approved' }, { 'If-Match': String(s.headers['etag']) });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect(on.body.version).toBe(1);

    const g = await api.call('post', `/access-requests/${made.body.id}/grant`, { profile_id: profileId, reason: 'grant view for the report' });
    expect(g.status, JSON.stringify(g.body)).toBe(204);
    const grants = await db.query('SELECT module_key, action FROM permission_grants WHERE profile_id = $1 ORDER BY module_key, action', [profileId]);
    expect(grants.rows).toContainEqual({ module_key: 'reports', action: 'view' });
    expect(grants.rows).toContainEqual({ module_key: 'sites', action: 'edit' });
    const req = await db.query('SELECT status, profile_id FROM access_requests WHERE id = $1', [made.body.id]);
    expect(req.rows[0].status).toBe('granted');
    expect(req.rows[0].profile_id).toBe(profileId);

    const again = await api.call('post', `/access-requests/${made.body.id}/grant`, { profile_id: profileId, reason: 'second try here' });
    expect(again.status).toBe(409);
  });
});

describe('role responsibilities', () => {
  it('lists the grants of the role default profile with their modules, screens and owner', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const profileId = await makeProfile('RESP', [['sites', 'view'], ['sites', 'edit'], ['reports', 'view']]);
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await api.stepUp(admin.password)).status).toBe(200);
    const role = await api.call('get', `/roles/${a.roleId}`);
    expect(role.status).toBe(200);
    const patched = await api.call('patch', `/roles/${a.roleId}`, { default_profile_id: profileId, reason: 'set the default profile for the test' }, { 'If-Match': String(role.headers['etag']) });
    expect(patched.status).toBe(200);

    const res = await api.call('get', `/roles/${a.roleId}/responsibilities`);
    expect(res.status).toBe(200);
    expect(res.body.default_profile.id).toBe(profileId);
    const sites = (res.body.responsibilities as { module_key: string; module_name_en: string; actions: string[]; screens: { key: string; name_en: string }[]; owner_role: { code: string } }[])
      .find((r) => r.module_key === 'sites');
    expect(sites).toBeDefined();
    expect(sites!.module_name_en).toBe('Sites');
    expect(sites!.actions).toEqual(['edit', 'view']);
    expect(sites!.screens).toContainEqual({ key: 'sites.documents', name_en: 'Site documents' });
    expect(sites!.owner_role.code).toBe(role.body.code);
    const reports = (res.body.responsibilities as { module_key: string }[]).find((r) => r.module_key === 'reports');
    expect(reports).toBeDefined();
  });

  it('a role without a default profile carries no responsibilities', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const res = await api.call('get', `/roles/${a.roleId}/responsibilities`);
    expect(res.status).toBe(200);
    expect(res.body.default_profile).toBeNull();
    expect(res.body.responsibilities).toEqual([]);
  });
});
