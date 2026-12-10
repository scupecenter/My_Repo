import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** GAP2-05 (migration 8910): the door for security.m365_sso. System Admin changes it with a reason and If-Match; every change is audited; the default stays off. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let viewer: Actor;
const REASON = 'Enable the Entra preset for the pilot';
const CFG = { enabled: true, tenant_id: 'contoso.onmicrosoft.com', issuer_template: 'https://login.microsoftonline.com/{tenant}/v2.0', oidc_enabled: true, saml_enabled: false, scim_enabled: false, jit_provision: false, allowed_domains: ['Contoso.com'] };
const OFF = { ...CFG, enabled: false, tenant_id: '', oidc_enabled: false, allowed_domains: [] };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/m365-sso');
const put = (who: Actor, config: unknown, tag?: string, reason: string = REASON) => who.api.call('put', '/settings/m365-sso', { config, reason }, tag === undefined ? {} : { 'If-Match': tag });
const audits = () => q<{ reason: string; after: any }>(db, `SELECT reason, after FROM audit_log WHERE action = 'm365_sso_update' ORDER BY id`);

describe('the m365 door', () => {
  it('starts off, and a plain viewer cannot read or change it', async () => {
    const r = await read(admin);
    expect(r.status).toBe(200);
    expect(r.body.config.enabled).toBe(false);
    expect(r.body.can_edit).toBe(true);
    expect((await read(viewer)).status).toBe(403);
    expect((await put(viewer, CFG, etag(r))).status).toBe(403);
  });

  it('needs If-Match, a current version, a reason, a tenant and the preset before a carrier', async () => {
    const tag = etag(await read(admin));
    expect((await put(admin, CFG)).status).toBe(428);
    expect((await put(admin, CFG, '"1"')).status).toBe(412);
    expect((await put(admin, CFG, tag, 'x')).status).toBe(422);
    expect((await put(admin, { ...CFG, tenant_id: '' }, tag)).status).toBe(422);
    expect((await put(admin, { ...OFF, oidc_enabled: true }, tag)).status).toBe(422);
  });

  it('saves, lowercases the domains, audits, and refuses the same value again', async () => {
    const before = (await audits()).length;
    const r = await put(admin, CFG, etag(await read(admin)));
    expect(r.status).toBe(200);
    expect(r.body.config.allowed_domains).toEqual(['contoso.com']);
    expect((await audits()).length).toBe(before + 1);
    expect((await audits()).at(-1)!.reason).toBe(REASON);
    expect((await put(admin, CFG, etag(await read(admin)))).status).toBe(409);
  });

  it('turns the preset back off', async () => {
    const r = await put(admin, OFF, etag(await read(admin)));
    expect(r.status).toBe(200);
    expect(r.body.config.enabled).toBe(false);
  });

  it('is guarded against a generic writer', async () => {
    const trg = await q<{ tgname: string }>(db, `SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.settings'::regclass AND tgname LIKE 'b_settings_m365_sso%' AND NOT tgisinternal ORDER BY tgname`);
    expect(trg.map((r) => r.tgname)).toEqual(['b_settings_m365_sso', 'b_settings_m365_sso_delete', 'b_settings_m365_sso_update']);
    await db.query('BEGIN');
    try {
      // A signed-in System Admin passes the row policy of settings (edit right), so the refusal below is the trigger's, not an empty UPDATE.
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE pmis_app');
      await expect(db.query(`UPDATE settings SET value = '{"enabled": true}'::jsonb WHERE key = 'security.m365_sso'`)).rejects.toThrow(/permission denied|changes only through/);
    } finally {
      await db.query('ROLLBACK');
    }
    expect((await read(admin)).body.config.enabled).toBe(false);
  });
});
