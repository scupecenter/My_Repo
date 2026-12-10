import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/**
 * Contract 0.15.8404 and 0.15.8405 (migrations 8404, 8405): a report notice to saved company contacts, behind a switch that is OFF by default; the file on the mail and its options;
 * the mail kind report_company_contact that stays behind the Mail policy; the right (view and edit of Contractors, or System Admin); every change and send is audited.
 */
let app: NestExpressApplication;
let db: PgClient;
let savedPolicy: unknown;
let savedSetting: unknown;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  savedPolicy = (await db.query(`SELECT value FROM settings WHERE key = 'mail.policy'`)).rows[0]?.value;
  savedSetting = (await db.query(`SELECT value FROM settings WHERE key = 'reports.company_contacts'`)).rows[0]?.value;
});
afterAll(async () => {
  if (savedPolicy) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'mail.policy'`, [JSON.stringify(savedPolicy)]);
  if (savedSetting) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'reports.company_contacts'`, [JSON.stringify(savedSetting)]);
  await db.end();
});

const contact = async (email: string | null) => {
  const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id`, [`RC ${Date.now()}${Math.random()}`]);
  const c = await db.query(`INSERT INTO company_contacts (party_id, name, email) VALUES ($1, 'Contact A', $2) RETURNING id`, [p.rows[0].id, email]);
  return { party: p.rows[0].id as string, id: c.rows[0].id as string };
};
const resetSetting = (value: object = { enabled: false }) => db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'reports.company_contacts'`, [JSON.stringify(value)]);
const policy = (kinds: object) => db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'mail.policy'`, [JSON.stringify({ version: 1, enabled: true, mode: 'internal_only', internal_domains: [], kinds })]);
const SENDER = [['procurement', 'view'], ['contractors', 'view'], ['contractors', 'edit']] as [string, string][];
const PDF = Buffer.from('%PDF-1.4\nreport\n%%EOF');

describe('report to company contacts', () => {
  it('is OFF by default: the send, the preview and the options are refused, nothing is queued, and only an admin can switch it on with a reason', async () => {
    await resetSetting();
    const a = await plainAdmin(app, db);
    const u = await actor(app, db, { grants: SENDER });
    const got = await u.api.call('get', '/settings/reports/company-contacts');
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ enabled: false, can_edit: false, text_enabled: true, attachments_enabled: false, allowed_types: ['pdf'], allow_upload: false, allow_executables: false, max_attachment_kb: 5120 });
    expect((await u.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'No right' }, { 'If-Match': `"${got.body.version}"` })).status).toBe(403);
    const { id, party } = await contact('notice-off@example.test');
    expect((await u.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [id] })).status).toBe(403);
    expect((await u.api.call('post', '/reports/procurement_status/send-contacts/preview', { contact_ids: [id] })).status).toBe(403);
    const o = await u.api.call('get', `/reports/company-contacts/options?party_id=${party}`);
    expect(o.body).toMatchObject({ enabled: false, contacts: [] });
    expect((await db.query(`SELECT 1 FROM mail_outbox WHERE to_address = 'notice-off@example.test'`)).rows.length).toBe(0);
    const mine = await a.api.call('get', '/settings/reports/company-contacts');
    expect((await a.api.call('put', '/settings/reports/company-contacts', { enabled: true }, { 'If-Match': `"${mine.body.version}"` })).status).toBe(422);
  });

  it('only a System Admin saves the setting, with a reason; the save is audited', async () => {
    await resetSetting();
    const a = await plainAdmin(app, db);
    const delegate = await actor(app, db, { grants: [...SENDER, ['settings', 'edit']] });
    const got = await a.api.call('get', '/settings/reports/company-contacts');
    expect((await delegate.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'Not an admin' }, { 'If-Match': `"${got.body.version}"` })).status).toBe(403);
    const on = await a.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'Contractors need the notice' }, { 'If-Match': `"${got.body.version}"` });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    const au = await db.query(`SELECT reason FROM audit_log WHERE action = 'reports_company_contacts_update' AND entity_id = 'reports.company_contacts' ORDER BY at DESC LIMIT 1`);
    expect(au.rows[0]?.reason).toBe('Contractors need the notice');
    expect((await a.api.call('put', '/settings/reports/company-contacts', { enabled: false, reason: 'Stale', }, { 'If-Match': `"${got.body.version}"` })).status).toBe(412);
  });

  it('the right to send is view and edit of Contractors (or System Admin)', async () => {
    await resetSetting({ enabled: true });
    const { party } = await contact('right@example.test');
    const viewOnly = await actor(app, db, { grants: [['procurement', 'view'], ['contractors', 'view']] });
    expect((await viewOnly.api.call('get', `/reports/company-contacts/options?party_id=${party}`)).status).toBe(403);
    const editor = await actor(app, db, { grants: SENDER });
    const o = await editor.api.call('get', `/reports/company-contacts/options?party_id=${party}`);
    expect(o.status).toBe(200);
    expect(o.body).toMatchObject({ enabled: true, text_enabled: true, attachments_enabled: false, contacts: [{ email: 'right@example.test' }] });
  });

  it('the catalogue of mail kinds lists the kind report_company_contact', async () => {
    const r = await db.query(`SELECT k ->> 'kind' AS kind FROM jsonb_array_elements(mail_kind_catalogue()) k`);
    expect(r.rows.map((x) => x.kind)).toContain('report_company_contact');
  });

  it('ON with the Mail policy internal only the mail is held back (skipped); with the kind set to internal_external it is queued with no figures; a contact without an email is refused', async () => {
    await resetSetting({ enabled: true });
    const sender = await actor(app, db, { grants: SENDER });
    const held = await contact('notice-held@example.test');
    const ok = await contact('notice-on@example.test');
    const noMail = await contact(null);
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [noMail.id] })).status).toBe(422);
    await policy({});
    const r1 = await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [held.id] });
    expect(r1.status).toBe(201);
    expect((await db.query(`SELECT status::text AS s FROM mail_outbox WHERE to_address = 'notice-held@example.test'`)).rows.map((x) => x.s)).toEqual(['suppressed']);
    await policy({ report_company_contact: { enabled: true, mode: 'internal_external' } });
    const r2 = await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [ok.id], note: 'For Monday' });
    expect(r2.status).toBe(201);
    const mails = await db.query(`SELECT body_text, status::text AS s, kind FROM mail_outbox WHERE to_address = 'notice-on@example.test'`);
    expect(mails.rows).toHaveLength(1);
    expect(mails.rows[0]).toMatchObject({ s: 'queued', kind: 'report_company_contact' });
    expect(mails.rows[0].body_text).not.toMatch(/"rows"|"groups"|http/);
    const log = await sender.api.call('get', '/reports/deliveries');
    const status = (id: string, c: string) => log.body.items.find((d: { id: string }) => d.id === id).contacts.find((x: { contact_id: string }) => x.contact_id === c).status;
    expect(status(r1.body.id, held.id)).toBe('skipped');
    expect(status(r2.body.id, ok.id)).toBe('queued');
    expect((await db.query(`SELECT 1 FROM mail_attachments a JOIN mail_outbox m ON m.id = a.outbox_id WHERE m.to_address = 'notice-on@example.test'`)).rows).toHaveLength(0);
    const a = await plainAdmin(app, db);
    const cur = await a.api.call('get', '/settings/reports/company-contacts');
    expect((await a.api.call('put', '/settings/reports/company-contacts', { enabled: false, reason: 'Back off' }, { 'If-Match': `"${cur.body.version}"` })).status).toBe(200);
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [ok.id] })).status).toBe(403);
  });

  it('the file options are validated: range, closed type list, executables, at least one form; attachments are off by default so the PDF and upload forms are refused', async () => {
    await resetSetting({ enabled: true });
    const a = await plainAdmin(app, db);
    const cur = await a.api.call('get', '/settings/reports/company-contacts');
    const put = (b: object) => a.api.call('put', '/settings/reports/company-contacts', { reason: 'Options test', enabled: true, ...b }, { 'If-Match': `"${cur.body.version}"` });
    expect((await put({ max_attachment_kb: 50 })).status).toBe(422);
    expect((await put({ max_attachment_kb: 20000 })).status).toBe(422);
    expect((await put({ allowed_types: ['pdf', 'made_up'] })).status).toBe(422);
    expect((await put({ allowed_types: ['pdf', 'exe'] })).status).toBe(422);
    expect((await put({ text_enabled: false })).status).toBe(422);
    const sender = await actor(app, db, { grants: SENDER });
    const c = await contact('files-off@example.test');
    const off = await sender.api.call('post', '/reports/procurement_status/send-contacts/preview', { contact_ids: [c.id], format: 'pdf' });
    expect(off.status).toBe(422);
    const up = await sender.api.call('post', '/reports/procurement_status/send-contacts/preview').attach('file', PDF, 'a.pdf').field('payload', JSON.stringify({ contact_ids: [c.id], format: 'upload' }));
    expect(up.status).toBe(422);
    const ok = await put({ attachments_enabled: true, allowed_types: ['pdf', 'docx', 'xlsx'], allow_upload: true, max_attachment_kb: 2048 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ attachments_enabled: true, allowed_types: ['pdf', 'docx', 'xlsx'], allow_upload: true, max_attachment_kb: 2048 });
  });

  it('with the options ON an uploaded file is previewed, checked against the Settings and stored only for a queued mail', async () => {
    await resetSetting({ enabled: true, attachments_enabled: true, allowed_types: ['pdf'], allow_upload: true, max_attachment_kb: 1024 });
    const sender = await actor(app, db, { grants: SENDER });
    const c = await contact('files-on@example.test');
    const send = (file: Buffer, name: string, path = 'send-contacts') => sender.api.call('post', `/reports/procurement_status/${path}`).attach('file', file, name).field('payload', JSON.stringify({ contact_ids: [c.id], format: 'upload' }));
    const pv = await send(PDF, 'summary.pdf', 'send-contacts/preview');
    expect(pv.status).toBe(200);
    expect(pv.body.attachment).toMatchObject({ filename: 'summary.pdf', source: 'upload' });
    expect((await send(Buffer.from('not a pdf'), 'summary.pdf', 'send-contacts/preview')).status).toBe(422);
    expect((await send(PDF, 'summary.docx', 'send-contacts/preview')).status).toBe(422);
    expect((await send(PDF, 'invoice.exe.pdf', 'send-contacts/preview')).status).toBe(422);
    await policy({});
    const held = await send(PDF, 'summary.pdf');
    expect(held.status).toBe(201);
    expect((await db.query(`SELECT 1 FROM mail_attachments a JOIN mail_outbox m ON m.id = a.outbox_id WHERE m.to_address = 'files-on@example.test'`)).rows).toHaveLength(0);
    await policy({ report_company_contact: { enabled: true, mode: 'internal_external' } });
    const queued = await send(PDF, 'summary.pdf');
    expect(queued.status).toBe(201);
    const att = await db.query(`SELECT a.filename, a.mime_type, a.size_bytes FROM mail_attachments a JOIN mail_outbox m ON m.id = a.outbox_id WHERE m.to_address = 'files-on@example.test'`);
    expect(att.rows).toEqual([{ filename: 'summary.pdf', mime_type: 'application/pdf', size_bytes: PDF.length }]);
    await resetSetting({ enabled: true, attachments_enabled: true, allowed_types: ['pdf'], allow_upload: false });
    expect((await send(PDF, 'summary.pdf', 'send-contacts/preview')).status).toBe(422);
  });

  it('the file check follows the Settings: type list, size, name, executables anywhere in the name, first bytes', async () => {
    const chk = async (name: string, bytes: Buffer, cfg: object) => (await db.query(`SELECT report_contact_file_check($1, $2::bytea, $3::jsonb) AS c`, [name, bytes, JSON.stringify(cfg)])).rows[0].c as string | null;
    const on = { attachments_enabled: true, allowed_types: ['pdf', 'docx', 'txt'], max_attachment_kb: 100, allow_executables: false };
    expect(await chk('a.pdf', PDF, on)).toBeNull();
    expect(await chk('a.pdf', PDF, { ...on, attachments_enabled: false })).toBe('attachments_off');
    expect(await chk('a.xlsx', PDF, on)).toBe('type_not_allowed');
    expect(await chk('a.pdf', Buffer.from('hello'), on)).toBe('content_mismatch');
    expect(await chk('a.docx', Buffer.from('PK\x03\x04zz'), on)).toBeNull();
    expect(await chk('invoice.exe.pdf', PDF, on)).toBe('executable_refused');
    expect(await chk('../a.pdf', PDF, on)).toBe('bad_file_name');
    expect(await chk('a.pdf', Buffer.concat([PDF, Buffer.alloc(101 * 1024)]), on)).toBe('attachment_too_large');
    expect(await chk('a.txt', Buffer.from('ok text'), on)).toBeNull();
    expect(await chk('a.txt', Buffer.from('bad\x00text'), on)).toBe('content_mismatch');
  });

  it('mail_attachments keeps the stored file with its size, and the application role has no direct access', async () => {
    const sender = await actor(app, db, { grants: SENDER });
    const m = await db.query(`INSERT INTO mail_outbox (kind, to_address, subject, body_text, status, created_by) VALUES ('report_company_contact', 'x@contractor.example', 's', 'b', 'suppressed', $1) RETURNING id`, [sender.user.id]);
    const id = m.rows[0].id as string;
    const ins = (name: string, buf: Buffer, size = buf.length) => db.query(`INSERT INTO mail_attachments (outbox_id, filename, mime_type, size_bytes, sha256, content) VALUES ($1, $2, 'application/pdf', $3, repeat('a', 64), $4)`, [id, name, size, buf]);
    await expect(ins('x.pdf', PDF, PDF.length + 1)).rejects.toThrow();
    await expect(ins('../x.pdf', PDF)).rejects.toThrow();
    await ins('x.pdf', PDF);
    const stranger = await actor(app, db, { grants: SENDER });
    const boss = await plainAdmin(app, db);
    const readAs = async (userId: string | null, over: Record<string, unknown> = {}) => {
      await db.query('BEGIN');
      try {
        await beginAs(db, userId, over);
        return (await db.query(`SELECT filename, mime_type FROM mail_attachment_of($1::uuid)`, [id])).rows;
      } finally {
        await db.query('ROLLBACK');
      }
    };
    const file = [{ filename: 'x.pdf', mime_type: 'application/pdf' }];
    expect(await readAs(null, { via: 'job', jobName: 'mail_send' })).toEqual(file);
    expect(await readAs(sender.user.id)).toEqual(file);
    expect(await readAs(boss.user.id)).toEqual(file);
    expect(await readAs(stranger.user.id)).toEqual([]);
    expect(await readAs(null, { via: 'job', jobName: 'other_job' })).toEqual([]);
    expect(await readAs(null)).toEqual([]);
    const priv = await db.query(`SELECT has_table_privilege('pmis_app', 'mail_attachments', 'SELECT') AS s, has_table_privilege('pmis_app', 'mail_attachments', 'INSERT') AS i`);
    expect(priv.rows[0]).toEqual({ s: false, i: false });
  });

  it('8408: the list of reports that may go to contacts: absent means all, a list refuses the others (API and database), it is validated, and null clears it', async () => {
    await resetSetting({ enabled: true });
    const a = await plainAdmin(app, db);
    const sender = await actor(app, db, { grants: SENDER });
    const c = await contact('notice-list@example.test');
    await policy({ report_company_contact: { enabled: true, mode: 'internal_external' } });
    const put = async (body: object) => {
      const got = await a.api.call('get', '/settings/reports/company-contacts');
      return a.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'Allowed reports', ...body }, { 'If-Match': `"${got.body.version}"` });
    };
    expect((await a.api.call('get', '/settings/reports/company-contacts')).body.reports ?? null).toBeNull();
    expect((await put({ reports: ['Bad Code'] })).status).toBe(422);
    expect((await put({ reports: ['issues_overview', 'issues_overview'] })).status).toBe(422);
    const ok = await put({ reports: ['issues_overview'] });
    expect(ok.status).toBe(200);
    expect(ok.body.reports).toEqual(['issues_overview']);
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [c.id] })).status).toBe(422);
    expect((await sender.api.call('post', '/reports/issues_overview/send-contacts', { contact_ids: [c.id] })).status).toBe(201);
    const cleared = await put({ reports: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.reports ?? null).toBeNull();
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [c.id] })).status).toBe(201);
  });

  it('a malformed (non-uuid) contact id is 422, and the options of one company never list the contacts of another', async () => {
    await resetSetting({ enabled: true });
    await policy({ report_company_contact: { enabled: true, mode: 'internal_external' } });
    const sender = await actor(app, db, { grants: SENDER });
    const cA = await contact('opts-a@example.test');
    const cB = await contact('opts-b@example.test');
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: ['not-a-uuid'] })).status).toBe(422);
    const o = await sender.api.call('get', `/reports/company-contacts/options?party_id=${cA.party}`);
    expect(o.status).toBe(200);
    const ids = (o.body.contacts as { id: string }[]).map((x) => x.id);
    expect(ids).toContain(cA.id);
    expect(ids).not.toContain(cB.id);
  });

  it('8409: figures_in_text, OFF by default; when ON the notice of the company ranking carries the score of that one company only (no rank, no other company), other reports stay figure-free', async () => {
    await resetSetting({ enabled: true });
    await policy({ report_company_contact: { enabled: true, mode: 'internal_external' } });
    const sender = await actor(app, db, { grants: SENDER });
    const a = await plainAdmin(app, db);
    const put = async (body: object) => {
      const got = await a.api.call('get', '/settings/reports/company-contacts');
      return a.api.call('put', '/settings/reports/company-contacts', { enabled: true, reason: 'Figures option', ...body }, { 'If-Match': `"${got.body.version}"` });
    };
    expect((await a.api.call('get', '/settings/reports/company-contacts')).body.figures_in_text).toBe(false);
    const run = await sender.api.call('post', '/reports/contractor_ranking/run', {});
    expect(run.status).toBe(200);
    const rows = run.body.rows as { name: string; total: string }[];
    expect(rows.length).toBeGreaterThan(0);
    const scored = rows.filter((r) => r.total !== '');
    const target = scored[0] ?? rows[0]!;
    const scoreLine = target.total === '' ? 'Overall score: Not enough data' : `Overall score: ${target.total} / 100`;
    const other = scored.find((r) => r.name !== target.name && r.total !== target.total);
    const partyOf = async (name: string) => (await db.query(`SELECT id FROM external_parties WHERE name = $1 LIMIT 1`, [name])).rows[0].id as string;
    const contactOf = async (name: string, email: string) =>
      (await db.query(`INSERT INTO company_contacts (party_id, name, email) VALUES ($1, 'Contact F', $2) RETURNING id`, [await partyOf(name), email])).rows[0].id as string;
    // OFF (the default): no figures, as before
    const offContact = await contactOf(target.name, 'notice-fig-off@example.test');
    expect((await sender.api.call('post', '/reports/contractor_ranking/send-contacts', { contact_ids: [offContact] })).status).toBe(201);
    const offMail = await db.query(`SELECT body_text FROM mail_outbox WHERE to_address = 'notice-fig-off@example.test'`);
    expect(offMail.rows[0].body_text).toContain('holds no figures');
    expect(offMail.rows[0].body_text).not.toContain('Overall score:');
    // ON: only the company's own score, no rank and no other company
    expect((await put({ figures_in_text: true })).status).toBe(200);
    expect((await a.api.call('get', '/settings/reports/company-contacts')).body.figures_in_text).toBe(true);
    const onContact = await contactOf(target.name, 'notice-fig-on@example.test');
    const sent = await sender.api.call('post', '/reports/contractor_ranking/send-contacts', { contact_ids: [onContact] });
    expect(sent.status).toBe(201);
    const onMail = await db.query(`SELECT body_text FROM mail_outbox WHERE to_address = 'notice-fig-on@example.test'`);
    expect(onMail.rows[0].body_text).toContain(scoreLine);
    expect(onMail.rows[0].body_text).not.toContain('holds no figures');
    expect(onMail.rows[0].body_text).not.toMatch(/Rank:/);
    if (other) {
      expect(onMail.rows[0].body_text).not.toContain(other.name);
      expect(onMail.rows[0].body_text).not.toContain(`Overall score: ${other.total}`);
    }
    // a preview shows the same text, and a non-ranking report stays figure-free even with the option ON
    const pvContact = await contactOf(target.name, 'notice-fig-pv@example.test');
    const pv = await sender.api.call('post', '/reports/contractor_ranking/send-contacts/preview', { contact_ids: [pvContact] });
    expect(pv.status).toBe(201);
    expect(pv.body.body).toContain(scoreLine);
    const plain = await contact('notice-fig-plain@example.test');
    expect((await sender.api.call('post', '/reports/procurement_status/send-contacts', { contact_ids: [plain.id] })).status).toBe(201);
    const plainMail = await db.query(`SELECT body_text FROM mail_outbox WHERE to_address = 'notice-fig-plain@example.test'`);
    expect(plainMail.rows[0].body_text).toContain('holds no figures');
    // the key is validated like every option key
    expect((await put({ figures_in_text: 'yes' })).status).toBe(422);
  });

  it('the door reads addresses only from company_contacts by id: an unknown id, an inactive contact or company, and a typed address are all refused and nothing is queued', async () => {
    await resetSetting({ enabled: true });
    await policy({ report_company_contact: { enabled: true, mode: 'internal_external' } });
    const sender = await actor(app, db, { grants: SENDER });
    const good = await contact('door-good@example.test');
    const off = await contact('door-inactive-contact@example.test');
    await db.query(`UPDATE company_contacts SET is_active = false WHERE id = $1`, [off.id]);
    const offCo = await contact('door-inactive-company@example.test');
    await db.query(`UPDATE external_parties SET is_active = false WHERE id = $1`, [offCo.party]);
    const send = (body: object) => sender.api.call('post', '/reports/issues_overview/send-contacts', body);
    const queued = async () => (await db.query(`SELECT count(*)::int AS n FROM mail_outbox WHERE to_address LIKE 'door-%@example.test'`)).rows[0].n as number;
    expect((await send({ contact_ids: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(422);
    expect((await send({ contact_ids: [good.id, '00000000-0000-4000-8000-000000000000'] })).status).toBe(422);
    expect((await send({ contact_ids: [off.id] })).status).toBe(422);
    expect((await send({ contact_ids: [offCo.id] })).status).toBe(422);
    expect((await send({ contact_ids: [good.id], email: 'typed@attacker.example' })).status).toBe(422);
    expect((await send({ contact_ids: [good.id], to: ['typed@attacker.example'] })).status).toBe(422);
    expect(await queued()).toBe(0);
    expect((await send({ contact_ids: [good.id] })).status).toBe(201);
    expect((await db.query(`SELECT to_address FROM mail_outbox WHERE to_address LIKE 'door-%@example.test'`)).rows.map((x) => x.to_address)).toEqual(['door-good@example.test']);
  });
});
