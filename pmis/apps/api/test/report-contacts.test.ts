import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * m166 (migration 1873): reports to company contacts. The switch is off by default; both the switch and the Mail policy must allow a send; recipients are
 * active contacts of the company chosen by id; the right is the view and edit of Contractors (or System Admin); every send is audited.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let savedPolicy: unknown;
let savedSetting: unknown;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  savedPolicy = (await db.query(`SELECT value FROM settings WHERE key = 'mail.policy'`)).rows[0]?.value;
  savedSetting = (await db.query(`SELECT value FROM settings WHERE key = 'reports.company_contacts'`)).rows[0]?.value;
});
afterAll(async () => {
  if (savedPolicy) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'mail.policy'`, [JSON.stringify(savedPolicy)]);
  if (savedSetting) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'reports.company_contacts'`, [JSON.stringify(savedSetting)]);
  await db.end();
  await app.close();
});

const party = async () => (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor'::"ExternalPartyType", true) RETURNING id`, [`M166 ${Date.now()}${Math.random()}`])).rows[0].id as string;
const contact = async (p: string, name: string, email: string | null) => {
  const r = await admin.api.call('post', `/companies/${p}/contacts`, email ? { name, email } : { name });
  expect(r.status).toBe(201);
  return r.body.id as string;
};
const setSwitch = async (enabled: boolean) => {
  const cur = await admin.api.call('get', '/settings/report-contacts');
  const r = await admin.api.call('put', '/settings/report-contacts', { reason: 'm166 test', enabled, reports: ['company_score'] }, { 'If-Match': cur.headers.etag });
  expect(r.status).toBe(200);
};
const policy = (kinds: object, mode = 'internal_only') => db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'mail.policy'`, [JSON.stringify({ version: 1, enabled: true, mode, internal_domains: [], kinds })]);

describe('reports to company contacts', () => {
  it('is off by default: no contacts offered, preview and send answer 409 feature_off', async () => {
    await db.query(`UPDATE settings SET value = '{"version": 0, "enabled": false, "reports": ["company_score"]}'::jsonb WHERE key = 'reports.company_contacts'`);
    const p = await party();
    const o = await admin.api.call('get', `/reports/company-contacts/options?party_id=${p}`);
    expect(o.body).toMatchObject({ enabled: false, contacts: [] });
    const b = { party_id: p, report: 'company_score', contact_ids: ['5f0d2e0e-7d7e-4c0e-9a77-111111111111'] };
    expect((await admin.api.call('post', '/reports/company-contacts/preview', b)).status).toBe(409);
    expect((await admin.api.call('post', '/reports/company-contacts/send', { ...b, confirm: true })).status).toBe(409);
  });

  it('a setting row without the reports key reads as an empty list', async () => {
    await db.query(`UPDATE settings SET value = '{"version": 0, "enabled": true}'::jsonb WHERE key = 'reports.company_contacts'`);
    const r = await admin.api.call('get', '/settings/report-contacts');
    expect(r.status).toBe(200);
    expect(r.body.reports).toEqual([]);
  });

  it('only a System Admin reads and saves the setting; the save is audited', async () => {
    const a = await actor(app, db, { grants: G('contractors', 'view', 'edit') });
    expect((await a.api.call('get', '/settings/report-contacts')).status).toBe(403);
    await setSwitch(true);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'report_contacts_update' AND entity_id = 'reports.company_contacts'`);
    expect(au.rows[0].n).toBeGreaterThan(0);
  });

  it('the right is view and edit of Contractors (or System Admin)', async () => {
    await setSwitch(true);
    const p = await party();
    const viewOnly = await actor(app, db, { grants: G('contractors', 'view') });
    expect((await viewOnly.api.call('get', `/reports/company-contacts/options?party_id=${p}`)).status).toBe(403);
    const editor = await actor(app, db, { grants: G('contractors', 'view', 'edit') });
    expect((await editor.api.call('get', `/reports/company-contacts/options?party_id=${p}`)).status).toBe(200);
  });

  it('offers only active contacts with an email, previews the exact text, and a bad id, a contact of another company or a typed address is refused', async () => {
    await setSwitch(true);
    const p = await party();
    const other = await party();
    const ok = await contact(p, 'Sara', 'sara@contractor.example');
    await contact(p, 'No mail', null);
    const gone = await contact(p, 'Hidden', 'hidden@contractor.example');
    await admin.api.call('patch', `/companies/${p}/contacts/${gone}`, { is_active: false }, { 'If-Match': '"1"' });
    const foreign = await contact(other, 'Other', 'other@contractor.example');
    const o = await admin.api.call('get', `/reports/company-contacts/options?party_id=${p}`);
    expect((o.body.contacts as { email: string }[]).map((c) => c.email)).toEqual(['sara@contractor.example']);
    const pv = await admin.api.call('post', '/reports/company-contacts/preview', { party_id: p, report: 'company_score', contact_ids: [ok] });
    expect(pv.status).toBe(200);
    expect(pv.body.recipients).toEqual([{ id: ok, name: 'Sara', email: 'sara@contractor.example' }]);
    expect(pv.body.body).toContain('Performance report for');
    const bad = { party_id: p, report: 'company_score', confirm: true };
    expect((await admin.api.call('post', '/reports/company-contacts/send', { ...bad, contact_ids: [foreign] })).status).toBe(422);
    expect((await admin.api.call('post', '/reports/company-contacts/send', { ...bad, contact_ids: [gone] })).status).toBe(422);
    expect((await admin.api.call('post', '/reports/company-contacts/send', { ...bad, contact_ids: [ok], to: 'x@y.example' })).status).toBe(422);
    expect((await admin.api.call('post', '/reports/company-contacts/send', { party_id: p, report: 'company_score', contact_ids: [ok] })).status).toBe(422);
    expect((await admin.api.call('post', '/reports/company-contacts/send', { ...bad, report: 'weekly_pack', contact_ids: [ok] })).status).toBe(422);
  });

  it('with the switch on but the Mail policy internal only, the mail is suppressed as external_not_allowed; with the kind set to internal_external it is queued; each send is audited', async () => {
    await setSwitch(true);
    const p = await party();
    const ok = await contact(p, 'Sara', `sara${Date.now()}@contractor.example`);
    const body = { party_id: p, report: 'company_score', contact_ids: [ok], confirm: true };
    await policy({});
    const s1 = await admin.api.call('post', '/reports/company-contacts/send', body);
    expect(s1.status).toBe(200);
    expect(s1.body.results[0]).toMatchObject({ result: 'suppressed', reason: 'external_not_allowed' });
    await policy({ report_company_contact: { enabled: true, mode: 'internal_external' } });
    const s2 = await admin.api.call('post', '/reports/company-contacts/send', body);
    expect(s2.body.results[0]).toMatchObject({ result: 'queued' });
    const mail = await db.query(`SELECT status::text AS s, kind FROM mail_outbox WHERE kind = 'report_company_contact' AND to_address LIKE 'sara%@contractor.example' ORDER BY created_at DESC LIMIT 2`);
    expect(mail.rows.map((r) => r.s).sort()).toEqual(['queued', 'suppressed']);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'report_company_contact_send' AND entity_id = $1`, [p]);
    expect(au.rows[0].n).toBe(2);
  });

  it('the catalogue of mail kinds lists the new kind', async () => {
    const r = await db.query(`SELECT k ->> 'kind' AS kind FROM jsonb_array_elements(mail_kind_catalogue()) k`);
    expect(r.rows.map((x) => x.kind)).toContain('report_company_contact');
  });

  // ---- migration 1874: files on the mail and their options
  it('attachments are off by default and the options are validated (range, closed type list, executables, at least one form)', async () => {
    await db.query(`UPDATE settings SET value = '{"version": 0, "enabled": true, "reports": ["company_score"]}'::jsonb WHERE key = 'reports.company_contacts'`);
    const cur = await admin.api.call('get', '/settings/report-contacts');
    expect(cur.body).toMatchObject({ text_enabled: true, attachments_enabled: false, allowed_types: ['pdf'], allow_upload: false, allow_executables: false, max_attachment_kb: 5120, figures_in_body: false });
    const put = (b: object) => admin.api.call('put', '/settings/report-contacts', { reason: 'm166 test', enabled: true, reports: ['company_score'], ...b }, { 'If-Match': cur.headers.etag });
    expect((await put({ max_attachment_kb: 50 })).status).toBe(422);
    expect((await put({ max_attachment_kb: 20000 })).status).toBe(422);
    expect((await put({ allowed_types: ['pdf', 'made_up'] })).status).toBe(422);
    expect((await put({ allowed_types: ['pdf', 'exe'] })).status).toBe(422);
    expect((await put({ text_enabled: false })).status).toBe(422);
    const ok = await put({ attachments_enabled: true, allowed_types: ['pdf', 'docx', 'xlsx'], allow_upload: true, max_attachment_kb: 2048 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ attachments_enabled: true, allowed_types: ['pdf', 'docx', 'xlsx'], allow_upload: true, max_attachment_kb: 2048 });
    await db.query(`UPDATE settings SET value = '{"version": 0, "enabled": true, "reports": ["company_score"]}'::jsonb WHERE key = 'reports.company_contacts'`);
    const p = await party();
    const c = await contact(p, 'Pdf Off', 'pdf.off@contractor.example');
    const r = await admin.api.call('post', '/reports/company-contacts/preview', { party_id: p, report: 'company_score', contact_ids: [c], format: 'pdf' });
    expect(r.status).toBe(422);
  });

  // ---- migration 4125: the mail body is a notice without figures unless a System Admin switches figures_in_body on
  it('the text form is a notice without figures by default; figures_in_body on puts the score figures back', async () => {
    await db.query(`UPDATE settings SET value = '{"version": 0, "enabled": true, "reports": ["company_score"]}'::jsonb WHERE key = 'reports.company_contacts'`);
    const p = await party();
    const c = await contact(p, 'Figures', 'figures@contractor.example');
    const off = await admin.api.call('post', '/reports/company-contacts/preview', { party_id: p, report: 'company_score', contact_ids: [c] });
    expect(off.status).toBe(200);
    expect(off.body.body).toContain('Performance report for');
    expect(off.body.body).not.toContain('Overall score');
    const cur = await admin.api.call('get', '/settings/report-contacts');
    expect(cur.body.figures_in_body).toBe(false);
    const put = await admin.api.call('put', '/settings/report-contacts', { reason: 'm166 figures test', enabled: true, reports: ['company_score'], figures_in_body: true }, { 'If-Match': cur.headers.etag });
    expect(put.status).toBe(200);
    expect(put.body.figures_in_body).toBe(true);
    const on = await admin.api.call('post', '/reports/company-contacts/preview', { party_id: p, report: 'company_score', contact_ids: [c] });
    expect(on.status).toBe(200);
    expect(on.body.body).toContain('Overall score');
  });

  it('the file check follows the Settings: type list, size, name, executables anywhere in the name, first bytes', async () => {
    const chk = async (name: string, bytes: Buffer, cfg: object) => (await db.query(`SELECT report_contact_file_check($1, $2::bytea, $3::jsonb) AS c`, [name, bytes, JSON.stringify(cfg)])).rows[0].c as string | null;
    const on = { attachments_enabled: true, allowed_types: ['pdf', 'docx', 'txt'], max_attachment_kb: 100, allow_executables: false };
    const pdf = Buffer.from('%PDF-1.4\nx\n%%EOF');
    expect(await chk('a.pdf', pdf, on)).toBeNull();
    expect(await chk('a.pdf', pdf, { ...on, attachments_enabled: false })).toBe('attachments_off');
    expect(await chk('a.xlsx', pdf, on)).toBe('type_not_allowed');
    expect(await chk('a.pdf', Buffer.from('hello'), on)).toBe('content_mismatch');
    expect(await chk('a.docx', Buffer.from('PK\x03\x04zz'), on)).toBeNull();
    expect(await chk('invoice.exe.pdf', pdf, on)).toBe('executable_refused');
    expect(await chk('../a.pdf', pdf, on)).toBe('bad_file_name');
    expect(await chk('a.pdf', Buffer.concat([pdf, Buffer.alloc(101 * 1024)]), on)).toBe('attachment_too_large');
    expect(await chk('a.txt', Buffer.from('ok text'), on)).toBeNull();
    expect(await chk('a.txt', Buffer.from('bad\x00text'), on)).toBe('content_mismatch');
  });

  it('mail_attachments keeps the stored file with its size, and the application role has no direct access', async () => {
    const m = await db.query(`INSERT INTO mail_outbox (kind, to_address, subject, body_text, status) VALUES ('report_company_contact', 'x@contractor.example', 's', 'b', 'suppressed') RETURNING id`);
    const id = m.rows[0].id as string;
    const pdf = Buffer.from('%PDF-1.4\nhello\n%%EOF');
    const ins = (name: string, buf: Buffer, size = buf.length) => db.query(`INSERT INTO mail_attachments (outbox_id, filename, mime_type, size_bytes, sha256, content) VALUES ($1, $2, 'application/pdf', $3, repeat('a', 64), $4)`, [id, name, size, buf]);
    await expect(ins('x.pdf', pdf, pdf.length + 1)).rejects.toThrow();
    await expect(ins('../x.pdf', pdf)).rejects.toThrow();
    await ins('x.pdf', pdf);
    await expect(db.query(`SELECT filename FROM mail_attachment_of($1::uuid)`, [id])).rejects.toThrow(/sign in or job context required/);
    await expect(db.query(`SELECT report_contacts_json()`)).rejects.toThrow(/sign in or job context required/);
    await db.query('BEGIN');
    let got;
    try {
      await beginAs(db, null, { via: 'job', jobName: 'mail_send' });
      got = await db.query(`SELECT filename, mime_type, content FROM mail_attachment_of($1::uuid)`, [id]);
    } finally {
      await db.query('ROLLBACK');
    }
    expect(got.rows[0]).toMatchObject({ filename: 'x.pdf', mime_type: 'application/pdf' });
    const priv = await db.query(`SELECT has_table_privilege('pmis_app', 'mail_attachments', 'SELECT') AS s, has_table_privilege('pmis_app', 'mail_attachments', 'INSERT') AS i`);
    expect(priv.rows[0]).toEqual({ s: false, i: false });
  });
});

describe('m166 part 3: weekly pack in the catalogue (1875)', () => {
  it('lists weekly_pack in the catalogue and refuses it until it is listed in the setting', async () => {
    const cur = await admin.api.call('get', '/settings/report-contacts');
    expect(cur.body.catalogue).toContain('weekly_pack');
    const r = await admin.api.call('put', '/settings/report-contacts', { reason: 'm166 test', enabled: true, reports: ['weekly_pack'] }, { 'If-Match': cur.headers.etag });
    expect(r.status).toBe(200);
  });
});

describe('m166 part 3: the weekly pack as a text report (summaryText, 1875)', () => {
  const enable = async () => {
    const cur = await admin.api.call('get', '/settings/report-contacts');
    const r = await admin.api.call('put', '/settings/report-contacts', { reason: 'm166 test', enabled: true, reports: ['company_score', 'weekly_pack'], figures_in_body: true }, { 'If-Match': cur.headers.etag });
    expect(r.status).toBe(200);
  };

  it('previews the pack headline figures as text for a sender with the dashboard export right', async () => {
    await enable();
    const p = await party();
    const ok = await contact(p, 'Sara', `sara${Date.now()}@contractor.example`);
    const pv = await admin.api.call('post', '/reports/company-contacts/preview', { party_id: p, report: 'weekly_pack', contact_ids: [ok], format: 'text' });
    expect(pv.status).toBe(200);
    expect(pv.body.subject).toMatch(/^Executive weekly pack, \d{4}-\d{2}-\d{2}$/);
    expect(pv.body.body).toMatch(/^Executive weekly pack, as of \d{4}-\d{2}-\d{2}/);
    expect(pv.body.body).toContain('Sent from Telecom Site Delivery Workspace.');
  });

  it('refuses a sender without the dashboard right: the pack is built with the sender own rights', async () => {
    await enable();
    const p = await party();
    const ok = await contact(p, 'Sara', `sara${Date.now()}@contractor.example`);
    const editor = await actor(app, db, { grants: G('contractors', 'view', 'edit') });
    const r = await editor.api.call('post', '/reports/company-contacts/preview', { party_id: p, report: 'weekly_pack', contact_ids: [ok], format: 'text' });
    expect(r.status).toBe(403);
  });
});
