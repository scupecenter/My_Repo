import type { NestExpressApplication } from '@nestjs/platform-express';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Headers, CORS and production guard Settings screen (SEC27-05..08, migration 202701020101):
 * GET /settings/security-locks?view=http and PUT /settings/security-locks {security_http}. Safe defaults (no CORS origins, shipped headers, every
 * guard check on), installer/environment source until the first save. Only a System Admin
 * changes them (a settings delegate does not), with a reason, a step-up and If-Match; every
 * change is audited `http_security_update`; a save applies to the next answers at once.
 * The suite always deletes the saved row again (bootstrap defaults back in force).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let delegateAll: Actor;
const REASON = 'set the headers and CORS for the test';
const DEF = {
  cors_origins: [] as string[],
  permissions_policy: 'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), clipboard-write=(self), '
    + 'geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), midi=(), accelerometer=(), gyroscope=(), magnetometer=(), '
    + 'autoplay=(), encrypted-media=(), picture-in-picture=(), web-share=(), xr-spatial-tracking=()',
  coop: 'same-origin', coep: 'credentialless', corp: 'same-origin',
  cors_max_age_seconds: 600, cors_allow_credentials: true,
  security_log_default_source: 'all', security_log_page_size: 50,
  production_guard_enabled: true, guard_require_https_cors: true, guard_require_secure_cookie: true,
  guard_require_https_base_url: true, guard_forbid_weak_headers: true,
};
const RESET = `DELETE FROM settings WHERE key = 'security.http'`;

beforeAll(async () => {
  app = await startApp({ httpHeadersStateFile: join(tmpdir(), `http-headers-test-${process.pid}`) });
  db = await superDb();
  await db.query(RESET);
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateAll.user.id, [['settings', 'edit']]);
});
afterAll(async () => {
  await db.query(RESET);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/security-locks?view=http');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/security-locks', { security_http: body }, tag === undefined ? {} : { 'If-Match': tag });
const stored = async (): Promise<any> => (await q<{ value: any }>(db, `SELECT value FROM settings WHERE key = 'security.http'`))[0]?.value;
const audits = () => q<{ before: any; after: any; reason: string; actor_id: string }>(db,
  `SELECT before, after, reason, actor_id::text AS actor_id FROM audit_log WHERE action = 'http_security_update' AND entity_id = 'security.http' ORDER BY id`);

describe('security http on the security-locks door', () => {
  it('safe defaults from the environment bootstrap, every signed-in user reads, only a System Admin can edit', async () => {
    for (const [who, can] of [[plain, false], [delegateAll, false], [admin, true]] as [Actor, boolean][]) {
      const r = await read(who);
      expect(r.status).toBe(200);
      expect(etag(r)).toMatch(/^"\d{1,10}"$/);
      expect(r.body).toMatchObject({ ...DEF, source: 'environment', notices: [], guard_problems: [], updated_by: null, can_edit: can });
    }
    expect((await new Api(app).raw('get', '/settings/security-locks?view=http')).status).toBe(401);
    const tag = etag(await read(admin));
    for (const who of [plain, delegateAll]) {
      const r = await put(who, { ...DEF, cors_origins: ['https://partner.example'], reason: REASON }, tag);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('action_forbidden');
    }
    expect(await stored()).toBeUndefined();
  });

  it('checks the body, If-Match, the step-up and exact origins only', async () => {
    const tag = etag(await read(admin));
    const body = { ...DEF, cors_origins: ['https://partner.example'], reason: REASON };
    expect((await put(admin, body)).status).toBe(428);
    const stale = await put(admin, body, '"1"');
    expect(stale.status).toBe(412);
    expect(stale.body.code).toBe('precondition_failed');
    const noStepUp = await put(noStep, body, tag);
    expect(noStepUp.status).toBe(401);
    expect(noStepUp.body.code).toBe('step_up_required');
    for (const bad of [
      { ...body, cors_origins: ['*'] },
      { ...body, cors_origins: ['https://partner.example/path'] },
      { ...body, cors_origins: ['https://partner.example', 'https://partner.example'] },
      { ...body, coop: 'bogus' },
      { ...body, cors_max_age_seconds: 999999 },
      { ...body, security_log_page_size: 0 },
      { ...body, permissions_policy: 'x="<script>"' },
      { ...body, reason: 'ab' },
      { ...body, extra: 1 },
    ]) {
      expect((await put(admin, bad, tag)).status, JSON.stringify(bad)).toBe(422);
    }
    expect(await stored()).toBeUndefined();
  });

  it('saves with before and after in the audit log, applies at once, same values refused (409), guard-off notice follows', async () => {
    const cur = await read(admin);
    const saved = await put(admin, { ...DEF, cors_origins: ['https://partner.example'], coop: 'same-origin-allow-popups', security_log_default_source: 'security', reason: REASON }, etag(cur));
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ cors_origins: ['https://partner.example'], security_log_default_source: 'security', source: 'database', updated_by: { id: admin.user.id }, can_edit: true });
    expect(etag(saved)).not.toBe(etag(cur));
    expect(await stored()).toMatchObject({ cors_origins: ['https://partner.example'], coop: 'same-origin-allow-popups' });
    // the header change was written to the state file the nginx apply unit watches
    expect(readFileSync(join(tmpdir(), `http-headers-test-${process.pid}`), 'utf8')).toContain('coop=same-origin-allow-popups');
    const a = await audits();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ actor_id: admin.user.id, reason: REASON });
    expect(a[0]!.before).toBeNull();
    expect(a[0]!.after).toMatchObject({ cors_origins: ['https://partner.example'] });
    // the save applies to the next answers: the listed origin is granted, others are not
    const granted = await new Api(app).raw('get', '/settings/security-locks?view=http').set('Origin', 'https://partner.example');
    expect(granted.headers['access-control-allow-origin']).toBe('https://partner.example');
    expect(granted.headers['cross-origin-opener-policy']).toBe('same-origin');
    const refused = await new Api(app).raw('get', '/settings/security-locks?view=http')
      .set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
    const same = await put(admin, { ...DEF, cors_origins: ['https://partner.example'], coop: 'same-origin-allow-popups', security_log_default_source: 'security', reason: REASON }, etag(saved));
    expect(same.status).toBe(409);
    expect(same.body.code).toBe('invalid_transition');
    const off = await put(admin, { ...DEF, cors_origins: ['https://partner.example'], coop: 'same-origin-allow-popups', security_log_default_source: 'security', production_guard_enabled: false, reason: REASON }, etag(saved));
    expect(off.status).toBe(200);
    expect(off.body.notices).toContain('production_guard_off');
    const back = await put(admin, { ...DEF, reason: REASON }, etag(off));
    expect(back.status).toBe(200);
    expect(back.body.notices).toEqual([]);
    expect(await audits()).toHaveLength(3);
  });

  it('the registry declares the key with its screen, owner door and safe defaults', async () => {
    const rows = await q<{ owner_door: string; screen: string; default_value: any }>(db,
      `SELECT owner_door, screen, default_value FROM settings_registry WHERE key = 'security.http'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ owner_door: 'admin_set_http_security', screen: '/settings/security-http' });
    expect(rows[0]!.default_value).toMatchObject({ cors_origins: [], coop: 'same-origin', production_guard_enabled: true });
  });
});
