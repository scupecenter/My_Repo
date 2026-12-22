import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';
import { SYSTEM_IDENTIFIER } from '../src/settings/system-identifier';

/**
 * Settings, Client Setup (migration 10860, contract 0.15.10860; footer migration 12230, contract 0.15.12230):
 * client branding (white-label), the trial period, and the standard system footer,
 * both admin settings off by default. GET /settings/client-setup, PUT branding/trial (reason, step-up, If-Match, audited),
 * GET trial/status and the public GET /ui/public/client-branding. The suite puts both settings back to off at the end.
 * Runs on its own database (TEST_DATABASE_URL_CSETUP): an expired trial with block_signin refuses every
 * non-admin sign-in, so on the shared database it would block parallel suites' test setup mid-window.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
const REASON = 'Client installation 2026-12-12';
const BRANDING_OFF = {
  enabled: false, client_name: '', short_name: '', primary_color: '', accent_color: '',
  font_family: 'default', default_theme: 'user',
  show_on_login: true, show_in_app: true, show_in_reports: true, show_in_emails: true,
  footer_text: '', support_email: '', website: '',
};
const FOOTER_LINK = { visible: true, url: '', title_en: '', title_ar: '', body_en: '', body_ar: '' };
const FOOTER_DEFAULT = {
  responsible_entity_en: '', responsible_entity_ar: '', contact_email: '', contact_url: '',
  jurisdiction_en: '', jurisdiction_ar: '', effective_date: '',
  show_on_login: true, show_in_settings: true, show_in_reports: true,
  links: {
    terms: { ...FOOTER_LINK }, privacy: { ...FOOTER_LINK }, security: { ...FOOTER_LINK }, support: { ...FOOTER_LINK },
    documentation: { ...FOOTER_LINK }, status: { ...FOOTER_LINK }, cookies: { ...FOOTER_LINK }, do_not_share: { ...FOOTER_LINK },
  },
};
const TRIAL_OFF = {
  enabled: false, duration_days: 30, started_at: null, demo_data: 'none', demo_seeded_at: null,
  show_banner: true, banner_text: '', warn_days: 7, expiry_behaviour: 'notify_only', visible_to: 'all',
};

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CSETUP as string });
  db = await superDbFor('CSETUP');
  admin = await plainAdmin(app, db);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'client.branding'`, [JSON.stringify(BRANDING_OFF)]);
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'client.trial'`, [JSON.stringify(TRIAL_OFF)]);
  await db.query(`UPDATE settings SET value = system_footer_default(), updated_by = NULL, updated_at = now() WHERE key = 'system.footer'`);
  await db.end();
  await app.close();
});

const read = (who: Actor) => who.api.call('get', '/settings/client-setup');
const putBranding = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/client-setup/branding', body, tag === undefined ? {} : { 'If-Match': tag });
const readFooter = (who: Actor) => who.api.call('get', '/settings/client-setup/footer');
const putFooter = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/client-setup/footer', body, tag === undefined ? {} : { 'If-Match': tag });
const putTrial = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/client-setup/trial', body, tag === undefined ? {} : { 'If-Match': tag });

describe('Client Setup (10860)', () => {
  it('reads off by default for every signed-in user; can_edit only for the admin', async () => {
    const a = await read(admin);
    expect(a.status).toBe(200);
    expect(a.body.branding.enabled).toBe(false);
    expect(a.body.branding.client_name).toBe(''); // the client name is separate from ui.product_name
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
    expect(stored[0]?.v.client_name).toBe('Acme Telecom'); // stored separately in client.branding
    const pname = await q<{ v: any }>(db, `SELECT value AS v FROM settings WHERE key = 'ui.product_name'`);
    expect(pname[0]?.v.name).not.toBe('Acme Telecom'); // branding never rewrites the product name
    const off = await putBranding(admin, { ...BRANDING_OFF, reason: REASON }, `"${res.body.branding.version}"`);
    expect(off.status).toBe(200);
    expect(off.body.branding.enabled).toBe(false);
  });

  it('saves the client font and default theme (12612), serves them publicly, refuses unknown values, and resets to the defaults', async () => {
    const cur = (await read(admin)).body;
    expect(cur.branding).toMatchObject({ font_family: 'default', default_theme: 'user' });
    expect((await putBranding(admin, { ...BRANDING_OFF, enabled: true, client_name: 'Acme', font_family: 'comic', reason: REASON }, `"${cur.branding.version}"`)).status).toBe(422);
    expect((await putBranding(admin, { ...BRANDING_OFF, enabled: true, client_name: 'Acme', default_theme: 'midnight', reason: REASON }, `"${cur.branding.version}"`)).status).toBe(422);
    const body = { ...BRANDING_OFF, enabled: true, client_name: 'Acme Telecom', primary_color: '#123456', font_family: 'arabic_first', default_theme: 'dark', reason: REASON };
    const res = await putBranding(admin, body, `"${cur.branding.version}"`);
    expect(res.status).toBe(200);
    expect(res.body.branding).toMatchObject({ font_family: 'arabic_first', default_theme: 'dark' });
    const pub = await plain.api.call('get', '/ui/public/client-branding');
    expect(pub.body).toMatchObject({ enabled: true, font_family: 'arabic_first', default_theme: 'dark' });
    const audits = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'client_branding_update' AND entity_id = 'client.branding' ORDER BY id DESC LIMIT 1`);
    expect(audits[0]?.after).toMatchObject({ font_family: 'arabic_first', default_theme: 'dark' });
    // Reset to default is the same audited save with the built-in values.
    const off = await putBranding(admin, { ...BRANDING_OFF, reason: REASON }, `"${res.body.branding.version}"`);
    expect(off.status).toBe(200);
    expect(off.body.branding).toMatchObject({ enabled: false, font_family: 'default', default_theme: 'user' });
    const pubOff = await plain.api.call('get', '/ui/public/client-branding');
    expect(pubOff.body.enabled).toBe(false);
    expect(pubOff.body.font_family).toBeUndefined();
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
      ...BRANDING_OFF, enabled: true, client_name: 'Acme Telecom', short_name: 'Acme', show_on_login: false,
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
    // show_in_emails is on: the fingerprint closes outbound email; show_on_login off does not hide it there.
    const foot = await q<{ f: string }>(db, `SELECT client_branding_email_footer() AS f`);
    expect(foot[0]?.f).toContain('Acme Telecom');
    expect(foot[0]?.f).toContain('Acme footer');
    expect(foot[0]?.f).toContain('support@acme.example');
    expect(foot[0]?.f).toContain('https://acme.example');
    const off = await putBranding(admin, { ...BRANDING_OFF, reason: REASON }, `"${res.body.branding.version}"`);
    expect(off.status).toBe(200);
    const footOff = await q<{ f: string }>(db, `SELECT client_branding_email_footer() AS f`);
    expect(footOff[0]?.f).toBe('');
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
  it('the standard footer defaults to the code identifier, current year, eight links, and the system version', async () => {
    const a = await readFooter(admin);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ identifier: SYSTEM_IDENTIFIER, year: new Date().getFullYear(), system_version: '0.15.12230', can_edit: true });
    expect(Object.keys(a.body.links).sort()).toEqual(['cookies', 'do_not_share', 'documentation', 'privacy', 'security', 'status', 'support', 'terms']);
    expect((await readFooter(plain)).status).toBe(403);
    const pub = await plain.api.call('get', '/ui/public/system-footer');
    expect(pub.status).toBe(200);
    expect(pub.body).toMatchObject({ identifier: SYSTEM_IDENTIFIER, year: new Date().getFullYear(), system_version: '0.15.12230' });
    expect(Object.keys(pub.body.links)).toHaveLength(8);
    const reg = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM settings_registry WHERE key = 'system.footer' AND owner_door = 'admin_set_system_footer'`);
    expect(reg[0]?.n).toBe(1);
  });

  it('refuses footer writes without admin rights, step-up, If-Match, safe links, or identifier/year override', async () => {
    const cur = (await readFooter(admin)).body;
    const body = { ...FOOTER_DEFAULT, responsible_entity_en: 'Example Telecom', reason: REASON };
    expect((await putFooter(plain, body, `"${cur.version}"`)).status).toBe(403);
    expect((await putFooter(noStep, body, `"${cur.version}"`)).status).toBe(401);
    expect((await putFooter(admin, body)).status).toBe(428);
    expect((await putFooter(admin, { ...body, identifier: 'Other' }, `"${cur.version}"`)).status).toBe(422);
    expect((await putFooter(admin, { ...body, year: 2000 }, `"${cur.version}"`)).status).toBe(422);
    expect((await putFooter(admin, { ...body, links: { ...FOOTER_DEFAULT.links, privacy: { ...FOOTER_LINK, url: 'http://example.com/privacy' } } }, `"${cur.version}"`)).status).toBe(422);
    expect((await putFooter(admin, { ...body, effective_date: '2026-02-30' }, `"${cur.version}"`)).status).toBe(422); // not a real calendar date
  });

  it('an expired trial enforces read_only then block_signin for non-admins; the admin stays exempt', async () => {
    const past = new Date(Date.now() - 2 * 86400_000).toISOString();
    let cur = (await read(admin)).body;
    const ro = await putTrial(admin, { ...TRIAL_OFF, enabled: true, duration_days: 1, started_at: past, expiry_behaviour: 'read_only', reason: REASON }, `"${cur.trial.version}"`);
    expect(ro.status).toBe(200);
    expect(ro.body.trial.status).toBe('expired');
    expect((await read(plain)).status).toBe(200); // reads still work
    const write = await putBranding(plain, { ...BRANDING_OFF, reason: REASON }, `"${cur.branding.version}"`);
    expect(write.status).toBe(403);
    expect(write.body.code).toBe('trial_read_only');
    const block = await putTrial(admin, { ...TRIAL_OFF, enabled: true, duration_days: 1, started_at: past, expiry_behaviour: 'block_signin', reason: REASON }, `"${ro.body.trial.version}"`);
    expect(block.status).toBe(200); // the admin can always reach and change the setting
    const denied = await read(plain);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('trial_expired');
    expect((await plain.api.call('get', '/settings/client-setup/trial/status')).status).toBe(200);
    expect((await read(admin)).status).toBe(200);
    cur = (await read(admin)).body;
    const off = await putTrial(admin, { ...TRIAL_OFF, reason: REASON }, `"${cur.trial.version}"`);
    expect(off.status).toBe(200);
    expect((await read(plain)).status).toBe(200);
  });

  it('saves footer entity, custom text, external link, and hidden link with audit; public read excludes hidden links', async () => {
    const cur = (await readFooter(admin)).body;
    const body = {
      ...FOOTER_DEFAULT,
      responsible_entity_en: 'Example Telecom', responsible_entity_ar: 'اتصالات مثال',
      contact_email: 'support@example.com', contact_url: 'https://example.com/support',
      jurisdiction_en: 'Example jurisdiction', effective_date: '2026-12-15',
      links: {
        ...FOOTER_DEFAULT.links,
        terms: { ...FOOTER_LINK, title_en: 'Terms of use', body_en: 'Custom terms.', body_ar: 'شروط مخصصة.' },
        privacy: { ...FOOTER_LINK, url: 'https://example.com/privacy' },
        cookies: { ...FOOTER_LINK, visible: false },
      },
      reason: REASON,
    };
    const res = await putFooter(admin, body, `"${cur.version}"`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ identifier: SYSTEM_IDENTIFIER, responsible_entity_en: 'Example Telecom' });
    expect(res.body.links.terms.body_en).toBe('Custom terms.');
    const pub = await plain.api.call('get', '/ui/public/system-footer');
    expect(pub.body.links.cookies).toBeUndefined();
    expect(pub.body.links.privacy.url).toBe('https://example.com/privacy');
    const stored = await q<{ v: any }>(db, `SELECT value AS v FROM settings WHERE key = 'system.footer'`);
    expect(stored[0]?.v.identifier).toBeUndefined();
    expect(stored[0]?.v.year).toBeUndefined();
    const audits = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'system_footer_update' AND entity_id = 'system.footer' ORDER BY id DESC LIMIT 1`);
    expect(audits[0]?.after.responsible_entity_en).toBe('Example Telecom');
    const again = await putFooter(admin, body, `"${res.body.version}"`);
    expect(again.status).toBe(409);
    const off = await putFooter(admin, { ...FOOTER_DEFAULT, reason: REASON }, `"${res.body.version}"`);
    expect(off.status).toBe(200);
    expect(off.body.responsible_entity_en).toBe('');
  });
});
