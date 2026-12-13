import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * Settings, Client Setup (migration 10860, contract 0.15.10860): client branding (white-label) and the trial period,
 * both admin settings off by default. GET /settings/client-setup, PUT branding/trial (reason, step-up, If-Match, audited),
 * GET trial/status and the public GET /ui/public/client-branding. The suite puts both settings back to off at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
const REASON = 'Client installation 2026-12-12';
const BRANDING_OFF = {
  enabled: false, client_name: '', short_name: '', primary_color: '', accent_color: '',
  show_on_login: true, show_in_app: true, show_in_reports: true, show_in_emails: true,
  footer_text: '', support_email: '', website: '',
};
const TRIAL_OFF = {
  enabled: false, duration_days: 30, started_at: null, demo_data: 'none', demo_seeded_at: null,
  show_banner: true, banner_text: '', warn_days: 7, expiry_behaviour: 'notify_only', visible_to: 'all',
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'client.branding'`, [JSON.stringify(BRANDING_OFF)]);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'client.trial'`, [JSON.stringify(TRIAL_OFF)]);
  await db.end();
  await app.close();
});

const read = (who: Actor) => who.api.call('get', '/settings/client-setup');
const putBranding = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/client-setup/branding', body, tag === undefined ? {} : { 'If-Match': tag });
const putTrial = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/client-setup/trial', body, tag === undefined ? {} : { 'If-Match': tag });

describe('Client Setup (10860)', () => {
  it('reads off by default for every signed-in user; can_edit only for the admin', async () => {
    const a = await read(admin);
    expect(a.status).toBe(200);
    expect(a.body.branding.enabled).toBe(false);
    expect(a.body.branding.client_name.length).toBeGreaterThan(1); // one branding source: ui.product_name
    expect(a.body.trial).toMatchObject({ enabled: false, status: 'disabled', duration_days: 30 });
    expect(a.body.can_edit).toBe(true);
    const p = await read(plain);
    expect(p.status).toBe(200);
    expect(p.body.can_edit).toBe(false);
  });

  it('the public branding read serves nothing while branding is off', async () => {
    const res = await plain.api.call('get', '/ui/public/client-branding');
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(false);
    expect(res.body.client_name).toBeUndefined();
  });

  it('refuses writes without admin rights, step-up, If-Match or a valid body', async () => {
    const cur = (await read(admin)).body;
    expect((await putBranding(plain, { ...BRANDING_OFF, enabled: true, client_name: 'Acme', reason: REASON }, `"${cur.branding.version}"`)).status).toBe(403);
    expect((await putBranding(noStep, { ...BRANDING_OFF, enabled: true, client_name: 'Acme', reason: REASON }, `"${cur.branding.version}"`)).status).toBe(401);
    expect((await putBranding(admin, { ...BRANDING_OFF, enabled: true, client_name: 'Acme', reason: REASON })).status).toBe(428);
    expect((await putBranding(admin, { ...BRANDING_OFF, enabled: true, client_name: '', reason: REASON }, `"${cur.branding.version}"`)).status).toBe(422);
    expect((await putBranding(admin, { ...BRANDING_OFF, primary_color: 'red', reason: REASON }, `"${cur.branding.version}"`)).status).toBe(422);
    expect((await putTrial(admin, { ...TRIAL_OFF, duration_days: 0, reason: REASON }, `"${cur.trial.version}"`)).status).toBe(422);
  });

  it('saves branding with audit; the public read then serves the fingerprint; saving the same values is 409', async () => {
    const cur = (await read(admin)).body;
    const body = { ...BRANDING_OFF, enabled: true, client_name: 'Acme Telecom', primary_color: '#123456', reason: REASON };
    const res = await putBranding(admin, body, `"${cur.branding.version}"`);
    expect(res.status).toBe(200);
    expect(res.body.branding).toMatchObject({ enabled: true, client_name: 'Acme Telecom', primary_color: '#123456' });
    const pub = await plain.api.call('get', '/ui/public/client-branding');
    expect(pub.body).toMatchObject({ enabled: true, client_name: 'Acme Telecom', primary_color: '#123456' });
    const again = await putBranding(admin, body, `"${res.body.branding.version}"`);
    expect(again.status).toBe(409);
    const audits = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'client_branding_update' AND entity_id = 'client.branding' ORDER BY id DESC LIMIT 1`);
    expect(audits[0]?.after).toMatchObject({ enabled: true, client_name: 'Acme Telecom' });
    const stored = await q<{ v: any }>(db, `SELECT value AS v FROM settings WHERE key = 'client.branding'`);
    expect(stored[0]?.v.client_name).toBeUndefined(); // the name lives only in ui.product_name
    const pname = await q<{ v: any }>(db, `SELECT value AS v FROM settings WHERE key = 'ui.product_name'`);
    expect(pname[0]?.v.name).toBe('Acme Telecom');
    const off = await putBranding(admin, { ...BRANDING_OFF, reason: REASON }, `"${res.body.branding.version}"`);
    expect(off.status).toBe(200);
    expect(off.body.branding.enabled).toBe(false);
  });

  it('enabling the trial starts it now; status reads active; expiry behaviour and demo data are stored', async () => {
    const cur = (await read(admin)).body;
    const res = await putTrial(admin, { ...TRIAL_OFF, enabled: true, duration_days: 14, demo_data: 'sample', expiry_behaviour: 'read_only', reason: REASON }, `"${cur.trial.version}"`);
    expect(res.status).toBe(200);
    expect(res.body.trial).toMatchObject({ enabled: true, status: 'active', demo_data: 'sample', expiry_behaviour: 'read_only' });
    expect(res.body.trial.started_at).toBeTruthy();
    expect(res.body.trial.days_remaining).toBeGreaterThan(0);
    const st = await plain.api.call('get', '/settings/client-setup/trial/status');
    expect(st.status).toBe(200);
    expect(st.body.status).toBe('active');
    const audits = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'client_trial_update' AND entity_id = 'client.trial' ORDER BY id DESC LIMIT 1`);
    expect(audits[0]?.after).toMatchObject({ enabled: true, duration_days: 14 });
    const off = await putTrial(admin, { ...TRIAL_OFF, reason: REASON }, `"${res.body.trial.version}"`);
    expect(off.status).toBe(200);
    expect(off.body.trial.status).toBe('disabled');
  });

  it('the public branding read serves nothing while show_on_login is off; the signed-in read still carries it', async () => {
    const cur = (await read(admin)).body;
    const body = {
      ...BRANDING_OFF, enabled: true, client_name: 'Acme Telecom', show_on_login: false,
      footer_text: 'Acme footer', support_email: 'support@acme.example', website: 'https://acme.example', reason: REASON,
    };
    const res = await putBranding(admin, body, `"${cur.branding.version}"`);
    expect(res.status).toBe(200);
    const pub = await plain.api.call('get', '/ui/public/client-branding');
    expect(pub.status).toBe(200);
    expect(pub.body.enabled).toBe(false);
    expect(pub.body.client_name).toBeUndefined();
    expect(pub.body.support_email).toBeUndefined();
    expect(pub.body.website).toBeUndefined();
    expect(pub.body.footer_text).toBeUndefined();
    const signedIn = await read(plain);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.branding).toMatchObject({ enabled: true, show_on_login: false, support_email: 'support@acme.example' });
    const off = await putBranding(admin, { ...BRANDING_OFF, reason: REASON }, `"${res.body.branding.version}"`);
    expect(off.status).toBe(200);
  });

  it('visible_to admins is enforced server-side: a plain user gets the redacted trial, the admin the real one', async () => {
    const cur = (await read(admin)).body;
    const res = await putTrial(admin, { ...TRIAL_OFF, enabled: true, duration_days: 14, demo_data: 'sample', banner_text: 'Admins only trial', visible_to: 'admins', reason: REASON }, `"${cur.trial.version}"`);
    expect(res.status).toBe(200);
    expect(res.body.trial).toMatchObject({ enabled: true, status: 'active', banner_text: 'Admins only trial', visible_to: 'admins' });
    const plainStatus = await plain.api.call('get', '/settings/client-setup/trial/status');
    expect(plainStatus.status).toBe(200);
    expect(plainStatus.body).toMatchObject({ enabled: false, status: 'disabled', show_banner: false, banner_text: '', demo_data: 'none' });
    expect(plainStatus.body.started_at).toBeNull();
    expect(plainStatus.body.ends_at).toBeNull();
    const plainState = await read(plain);
    expect(plainState.status).toBe(200);
    expect(plainState.body.trial).toMatchObject({ enabled: false, status: 'disabled', banner_text: '' });
    expect(plainState.body.trial.updated_by).toBeNull();
    expect(plainState.body.can_edit).toBe(false);
    const adminStatus = await admin.api.call('get', '/settings/client-setup/trial/status');
    expect(adminStatus.body).toMatchObject({ enabled: true, status: 'active', banner_text: 'Admins only trial' });
    const off = await putTrial(admin, { ...TRIAL_OFF, reason: REASON }, `"${res.body.trial.version}"`);
    expect(off.status).toBe(200);
    expect(off.body.trial.status).toBe('disabled');
  });
});
