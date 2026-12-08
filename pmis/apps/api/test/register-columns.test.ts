import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbRcols } from './helpers';
import { Team, createRec, recPath } from './reg-helpers';
import { team } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { day, downloadTemplate, fillTemplate, uploadFile } from './tpl-helpers';

/**
 * Migration 0095: the admin manages the columns, sections and name of a register (GECOL power as the example). Its own database (TEST_DATABASE_URL_RCOLS):
 * the suite adds, converts and deletes columns, which issues new register template versions. The tests build on one another, in order.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let t: Team;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_RCOLS as string });
  db = await superDbRcols();
  admin = await plainAdmin(app, db, true);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'entry' });
  t = await team(app, db, 'gecol', 'gecol', 5);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

/** One GECOL record per site: the previous one is voided (which frees the slot) before the next is created. */
const clear = () => db.query(`UPDATE register_records SET state = 'voided' WHERE register_key = 'gecol' AND site_id = $1 AND state <> 'voided'`, [t.site.id]);
const rec = async (data: Record<string, unknown>) => { await clear(); return createRec(t, data); };
const REASON = 'The owner asked for a new column';
const F = '/registers/gecol/fields';
const add = (body: Record<string, unknown>, who: Actor = admin) => who.api.call('post', F, { reason: REASON, ...body });
const screen = async (): Promise<{ register: Record<string, any>; sections: Record<string, any>[]; fields: Record<string, any>[] }> => (await admin.api.call('get', F)).body;
const field = async (code: string): Promise<Record<string, any> | undefined> => (await screen()).fields.find((f) => f.code === code);

describe('access', () => {
  it('only the System Admin (or a delegate of fields.edit) reads or writes the screen', async () => {
    expect((await plain.api.call('get', F)).status).toBe(403);
    expect((await add({ code: 'x_probe', label_en: 'Probe', field_type: 'text' }, plain)).status).toBe(403);
    const s = await admin.api.call('get', F);
    expect(s.status).toBe(200);
    expect(s.body.register).toMatchObject({ register_key: 'gecol' });
    expect(s.body.fields.length).toBeGreaterThan(10);
  });
  it('a reason is required', async () => {
    const r = await admin.api.call('post', F, { code: 'x_noreason', label_en: 'No reason', field_type: 'text' });
    expect(r.status).toBe(422);
  });
});

describe('the data types of a new column', () => {
  const types: [string, string][] = [
    ['text', 'text'], ['long_text', 'long_text'], ['number', 'number'], ['currency', 'currency'], ['percentage', 'percentage'], ['date', 'date'], ['datetime', 'datetime'],
    ['yes_no', 'yes_no'], ['user', 'user'], ['multi_user', 'multi_user'], ['site', 'site'], ['multi_site', 'multi_site'], ['external_party', 'external_party'],
    ['warehouse_item', 'warehouse_item'], ['email', 'email'], ['phone', 'phone'], ['link', 'link'],
  ];
  for (const [code, type] of types) {
    it(`adds a ${type} column and reads it back with that type`, async () => {
      const r = await add({ code: `c_${code}`, label_en: `Col ${type}`, label_ar: `عمود ${type}`, field_type: type, in_list: true });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(await field(`c_${code}`)).toMatchObject({ type, label_ar: `عمود ${type}`, is_active: true, is_system: false, in_template: true, in_export: true });
    });
  }

  it('refuses a duplicate code, a bad code and an unknown type', async () => {
    expect((await add({ code: 'c_text', label_en: 'Again', field_type: 'text' })).status).toBe(409);
    expect((await add({ code: 'Bad Code', label_en: 'Bad', field_type: 'text' })).status).toBe(422);
    expect((await add({ code: 'c_unknown', label_en: 'Bad', field_type: 'hologram' })).status).toBe(422);
  });

  it('checks the format of an entry: e-mail, phone, link, percentage, datetime and one site', async () => {
    const bad = async (data: Record<string, unknown>, path: string) => {
      const res = await t.entry.api.call('post', recPath('gecol'), { site_id: t.site.id, data: { pr_no: `GF-${Date.now()}`, request_date: '2026-01-05', ...data } });
      expect(res.status, JSON.stringify(data)).toBe(422);
      expect(JSON.stringify(res.body.errors)).toContain(path);
    };
    await bad({ c_email: 'not-an-email' }, '/data/c_email');
    await bad({ c_phone: 'call me' }, '/data/c_phone');
    await bad({ c_link: 'example.test' }, '/data/c_link');
    await bad({ c_percentage: 120 }, '/data/c_percentage');
    await bad({ c_datetime: '2026-13-40 10:00' }, '/data/c_datetime');
    const ok = await rec( { pr_no: `GF-OK-${Date.now()}`, request_date: '2026-01-05', c_email: 'a.b@example.test', c_phone: '+218 91 000 0000', c_link: 'https://example.test/x',
      c_percentage: 42.5, c_currency: 1250.75, c_datetime: '2026-01-05 10:30', c_long_text: 'a long note' });
    expect(ok.data).toMatchObject({ c_email: 'a.b@example.test', c_percentage: 42.5, c_currency: 1250.75 });
  });
});

describe('a computed column', () => {
  it('is read-only and filled from two columns at every save', async () => {
    expect((await add({ code: 'q_a', label_en: 'Qty A', field_type: 'number' })).status).toBe(201);
    expect((await add({ code: 'q_b', label_en: 'Qty B', field_type: 'number' })).status).toBe(201);
    const bad = await add({ code: 'q_bad', label_en: 'Bad', field_type: 'computed', formula: { op: 'sum', a: 'q_a', b: 'nothing' } });
    expect(bad.status).toBe(422);
    const r = await add({ code: 'q_sum', label_en: 'Sum', field_type: 'computed', formula: { op: 'sum', a: 'q_a', b: 'q_b' }, in_list: true });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await field('q_sum')).toMatchObject({ type: 'computed' });
    await clear();
    const typed = await t.entry.api.call('post', recPath('gecol'), { site_id: t.site.id, data: { pr_no: `GC-${Date.now()}`, request_date: '2026-01-05', q_sum: 5 } });
    expect(typed.status).toBe(422);
    const made = await rec( { pr_no: `GC-OK-${Date.now()}`, request_date: '2026-01-05', q_a: 4, q_b: 6.5 });
    expect(made.data.q_sum).toBe(10.5);
    // a computed column keeps its type
    const ch = await admin.api.call('patch', `${F}/q_sum`, { reason: REASON, field_type: 'number' });
    expect(ch.status).toBe(422);
  });
});

describe('an auto-number column', () => {
  it('numbers new records, keeps a given value and refuses typing', async () => {
    const bad = await add({ code: 'an_bad', label_en: 'Bad', field_type: 'auto_number', auto_number: { prefix: 'bad prefix!' } });
    expect(bad.status).toBe(422);
    const req = await add({ code: 'an_req', label_en: 'Req', field_type: 'auto_number', required: true });
    expect(req.status).toBe(422);
    const r = await add({ code: 'an_no', label_en: 'Number', field_type: 'auto_number', auto_number: { prefix: 'T-', pad: 3, start: 7 } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await field('an_no')).toMatchObject({ type: 'auto_number', auto_number: { prefix: 'T-', pad: 3, start: 7 } });
    await clear();
    const typed = await t.entry.api.call('post', recPath('gecol'), { site_id: t.site.id, data: { pr_no: `GC-AN0-${Date.now()}`, request_date: '2026-01-05', an_no: 'X-1' } });
    expect(typed.status).toBe(422);
    const one = await rec({ pr_no: `GC-AN1-${Date.now()}`, request_date: '2026-01-05' });
    expect(one.data.an_no).toBe('T-007');
    const ch = await admin.api.call('patch', `${F}/an_no`, { reason: REASON, field_type: 'text' });
    expect(ch.status).toBe(422);
  });
});

describe('a currency code', () => {
  it('is kept on a currency column and refused elsewhere', async () => {
    expect((await add({ code: 'cc_bad', label_en: 'Bad', field_type: 'currency', currency: 'usd' })).status).toBe(422);
    expect((await add({ code: 'cc_num', label_en: 'Num', field_type: 'number', currency: 'USD' })).status).toBe(422);
    const r = await add({ code: 'cc_amt', label_en: 'Amount', field_type: 'currency', currency: 'LYD' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await field('cc_amt')).toMatchObject({ type: 'currency', currency: 'LYD' });
    const ch = await admin.api.call('patch', `${F}/cc_amt`, { reason: REASON, currency: 'EUR' });
    expect(ch.status, JSON.stringify(ch.body)).toBe(200);
    expect(await field('cc_amt')).toMatchObject({ currency: 'EUR' });
    const clr = await admin.api.call('patch', `${F}/cc_amt`, { reason: REASON, currency: null });
    expect(clr.status).toBe(200);
    expect((await field('cc_amt'))?.currency).toBeUndefined();
  });
});

describe('a scan column', () => {
  it('is a text column that tells the form to show the scan button', async () => {
    const r = await add({ code: 'sc_serial', label_en: 'Serial', field_type: 'scan' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await field('sc_serial')).toMatchObject({ type: 'scan' });
    const made = await rec({ pr_no: `GC-SC-${Date.now()}`, request_date: '2026-01-05', sc_serial: 'SN-12345' });
    expect(made.data.sc_serial).toBe('SN-12345');
    const ch = await admin.api.call('patch', `${F}/sc_serial`, { reason: REASON, field_type: 'text' });
    expect(ch.status).toBe(422);
  });
});

describe('a computed column with an expression', () => {
  it('fills from a formula tree and refuses a bad one', async () => {
    expect((await add({ code: 'x_p', label_en: 'Price X', field_type: 'number' })).status).toBe(201);
    expect((await add({ code: 'x_q', label_en: 'Qty X', field_type: 'number' })).status).toBe(201);
    const f = (code: string) => ({ code, label_en: code, field_type: 'computed', in_list: true });
    const bad = await add({ ...f('x_bad'), formula: { expr: { op: 'add', args: [{ field: 'x_p' }, { field: 'nothing' }] } } });
    expect(bad.status).toBe(422);
    const wrongArgs = await add({ ...f('x_bad2'), formula: { expr: { op: 'div', args: [{ field: 'x_p' }] } } });
    expect(wrongArgs.status).toBe(422);
    const expr = { op: 'round', digits: 2, args: [{ op: 'div', args: [{ op: 'mul', args: [{ field: 'x_p' }, { field: 'x_q' }] }, { const: 3 }] }] };
    const r = await add({ ...f('x_calc'), formula: { expr } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await clear();
    const made = await rec({ pr_no: `GC-X-${Date.now()}`, request_date: '2026-01-05', x_p: 10, x_q: 2 });
    expect(made.data.x_calc).toBe(6.67);
  });
});

describe('a list column', () => {
  it('picks an existing catalogue', async () => {
    expect((await admin.api.call('post', '/list-catalogues', { code: 'ExistingProbe', name_en: 'Existing probe', reason: REASON })).status).toBe(201);
    expect((await admin.api.call('post', '/list-catalogues/ExistingProbe/values', { code: 'One', reason: REASON })).status).toBe(201);
    const cat = [{ code: 'ExistingProbe' }];
    const r = await add({ code: 'l_existing', label_en: 'Existing list', field_type: 'list', list_catalogue: cat[0]!.code });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await field('l_existing')).toMatchObject({ type: 'list', list_catalogue: cat[0]!.code });
  });
  it('creates a new catalogue with its values in the same step, single and multi', async () => {
    const r = await add({ code: 'l_new', label_en: 'Priority', field_type: 'list', new_list: { name_en: 'Gecol priority', name_ar: 'أولوية', values: [{ label_en: 'High', label_ar: 'عالية' }, { label_en: 'Low' }] } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const f = await field('l_new');
    expect(f).toMatchObject({ type: 'list', list_catalogue_name: 'Gecol priority' });
    const vals = await q<{ code: string }>(db, `SELECT code FROM list_values WHERE catalogue_code = $1 ORDER BY sort_order`, [f!.list_catalogue]);
    expect(vals.map((v) => v.code)).toEqual(['High', 'Low']);
    const m = await add({ code: 'l_multi', label_en: 'Tags', field_type: 'multi_list', list_catalogue: f!.list_catalogue });
    expect(m.status).toBe(201);
    expect(await field('l_multi')).toMatchObject({ type: 'multi_list' });
    const made = await rec( { pr_no: `GL-${Date.now()}`, request_date: '2026-01-05', l_new: 'High', l_multi: ['High', 'Low'] });
    expect(made.data).toMatchObject({ l_new: 'High', l_multi: ['High', 'Low'] });
    await clear();
    expect((await t.entry.api.call('post', recPath('gecol'), { site_id: t.site.id, data: { pr_no: `GL2-${Date.now()}`, request_date: '2026-01-05', l_new: 'Nope' } })).status).toBe(422);
  });
  it('a list column needs a list', async () => {
    expect((await add({ code: 'l_none', label_en: 'No list', field_type: 'list' })).status).toBe(422);
  });
});

describe('a document column', () => {
  it('creates its Document Library slot automatically', async () => {
    const r = await add({ code: 'd_report', label_en: 'Inspection report', label_ar: 'تقرير', field_type: 'document' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await field('d_report')).toMatchObject({ type: 'document' });
    const o = await q<{ options: { doc_type_code: string } }>(db, `SELECT options FROM register_fields WHERE register_key = 'gecol' AND code = 'd_report'`);
    const dt = await q<{ name_en: string; is_active: boolean; lib_managed: boolean; published_version: number; mandatory: boolean }>(db,
      `SELECT d.name_en, d.is_active, d.lib_managed, d.published_version, v.is_mandatory AS mandatory FROM document_types d LEFT JOIN document_type_versions v ON v.doc_type_id = d.id AND v.version_no = d.published_version WHERE d.code = $1`, [o[0]!.options.doc_type_code]);
    expect(dt[0]).toMatchObject({ name_en: 'Inspection report', is_active: true, lib_managed: true });
    expect(dt[0]!.published_version).toBeGreaterThan(0);
    const pl = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM document_type_placements p JOIN document_types d ON d.id = p.doc_type_id WHERE d.code = $1 AND p.kind = 'register' AND p.register_key = 'gecol'`, [o[0]!.options.doc_type_code]);
    expect(pl[0]!.n).toBe('1');
  });
});

describe('edit: rename, required, section, order, visibility', () => {
  it('renames in English and Arabic, turns required on (flag, not block) and changes visibility', async () => {
    await rec( { pr_no: `GR-${Date.now()}`, request_date: '2026-01-05' });
    const before = await field('c_text');
    const r = await admin.api.call('patch', `${F}/c_text`, { reason: REASON, label_en: 'Renamed text', label_ar: 'نص جديد', required: true, in_filter: true, in_template: false, in_export: false }, { 'If-Match': `"${before!.version}"` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.records_missing_value).toBeGreaterThan(0);
    expect(await field('c_text')).toMatchObject({ label_en: 'Renamed text', label_ar: 'نص جديد', required: true, in_filter: true, in_template: false, in_export: false });
    expect((await admin.api.call('patch', `${F}/c_text`, { reason: REASON, label_en: 'Stale' }, { 'If-Match': `"${before!.version}"` })).status).toBe(412);
    // the template no longer carries the hidden column
    const cols = (await q<{ c: { code: string }[] }>(db, `SELECT tpl_columns('gecol') AS c`))[0]!.c.map((c) => c.code);
    expect(cols).not.toContain('c_text');
    expect(cols).toContain('c_email');
  });
  it('reorders the columns', async () => {
    const codes = (await screen()).fields.map((f) => f.code as string);
    const moved = ['c_link', ...codes.filter((c) => c !== 'c_link')];
    const r = await admin.api.call('put', '/registers/gecol/fields-order', { reason: REASON, codes: moved });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await screen()).fields[0]!.code).toBe('c_link');
    expect((await admin.api.call('put', '/registers/gecol/fields-order', { reason: REASON, codes: ['nothing_here'] })).status).toBe(422);
  });
});

describe('sections', () => {
  let id = '';
  it('adds, renames (the columns follow), moves a column in and deletes only when empty', async () => {
    const a = await admin.api.call('post', '/registers/gecol/sections', { reason: REASON, name_en: 'Inspection', name_ar: 'التفتيش' });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    id = a.body.id;
    expect((await admin.api.call('post', '/registers/gecol/sections', { reason: REASON, name_en: 'inspection' })).status).toBe(409);
    expect((await admin.api.call('patch', `${F}/c_email`, { reason: REASON, section: 'Nowhere' })).status).toBe(422);
    expect((await admin.api.call('patch', `${F}/c_email`, { reason: REASON, section: 'Inspection' })).status).toBe(200);
    expect((await admin.api.call('delete', `/registers/gecol/sections/${id}`, { reason: REASON })).status).toBe(409);
    const re = await admin.api.call('patch', `/registers/gecol/sections/${id}`, { reason: REASON, name_en: 'Site inspection' });
    expect(re.status).toBe(200);
    expect(await field('c_email')).toMatchObject({ section: 'Site inspection' });
    expect((await admin.api.call('patch', `${F}/c_email`, { reason: REASON, section: null })).status).toBe(200);
    const del = await admin.api.call('delete', `/registers/gecol/sections/${id}`, { reason: REASON });
    expect(del.status, JSON.stringify(del.body)).toBe(200);
    expect((await screen()).sections.some((s) => s.id === id)).toBe(false);
  });
});

describe('the register name', () => {
  it('renames the register in English and Arabic; the template follows', async () => {
    const r = await admin.api.call('patch', '/registers/gecol', { reason: REASON, name_en: 'GECOL power supply', name_ar: 'كهرباء جيكول' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await screen()).register).toMatchObject({ name_en: 'GECOL power supply', name_ar: 'كهرباء جيكول' });
    const list = (await admin.api.call('get', '/registers')).body.items as { key?: string; register_key?: string; name_en?: string; name?: string }[];
    expect(JSON.stringify(list)).toContain('GECOL power supply');
  });
});

describe('type change with a conversion preview', () => {
  it('shows the preview, blocks when a value fails, asks to confirm, converts when all convert, and needs the step-up', async () => {
    expect((await add({ code: 'v_amount', label_en: 'Amount text', field_type: 'text' })).status).toBe(201);
    const a = await rec( { pr_no: `GT-A-${Date.now()}`, request_date: '2026-01-05', v_amount: '12.5' });
    const b = await rec( { pr_no: `GT-B-${Date.now()}`, request_date: '2026-01-05', v_amount: 'twelve' });
    const imp = await admin.api.call('get', `${F}/v_amount/impact?field_type=number`);
    expect(imp.status).toBe(200);
    expect(imp.body.conversion).toMatchObject({ convertible: 1, failed: 1 });
    expect(imp.body.conversion.failures[0]).toMatchObject({ value: 'twelve' });
    expect(imp.body.delete_mode).toBe('deactivate');
    const blocked = await admin.api.call('patch', `${F}/v_amount`, { reason: REASON, field_type: 'number' });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: 'conversion_blocked' });
    // without the step-up the change is refused before the database
    const ns = await noStep.api.call('patch', `${F}/v_amount`, { reason: REASON, field_type: 'number' });
    expect(ns.status).toBe(401);
    // fix the failing value (a draft record of the same register), then confirm
    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{v_amount}', '"13"') WHERE id = $1`, [b.id]);
    const un = await admin.api.call('patch', `${F}/v_amount`, { reason: REASON, field_type: 'number' });
    expect(un.status).toBe(409);
    expect(un.body).toMatchObject({ code: 'conversion_unconfirmed' });
    const ok = await admin.api.call('patch', `${F}/v_amount`, { reason: REASON, field_type: 'number', confirm_conversion: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.converted).toBeGreaterThan(0);
    expect(await field('v_amount')).toMatchObject({ type: 'number' });
    const vals = await q<{ v: unknown }>(db, `SELECT data -> 'v_amount' AS v FROM register_records WHERE id IN ($1, $2) ORDER BY data ->> 'pr_no'`, [a.id, b.id]);
    expect(vals.map((x) => x.v)).toEqual([12.5, 13]);
    const au = await q<{ before: Record<string, unknown>; after: Record<string, unknown> }>(db, `SELECT before, after FROM audit_log WHERE action = 'register_field_type_change' AND entity_id = 'gecol:v_amount'`);
    expect(au[0]!.before).toMatchObject({ type: 'text' });
    expect(au[0]!.after).toMatchObject({ type: 'number' });
  });
});

describe('delete: hard when no record ever held a value, otherwise deactivate; reactivate', () => {
  it('hard-deletes an unused column (step-up and reason needed) and audits it', async () => {
    expect((await add({ code: 'u_unused', label_en: 'Unused', field_type: 'text' })).status).toBe(201);
    expect((await noStep.api.call('delete', `${F}/u_unused`, { reason: REASON })).status).toBe(401);
    expect((await admin.api.call('delete', `${F}/u_unused`, {})).status).toBe(422);
    const imp = await admin.api.call('get', `${F}/u_unused/impact`);
    expect(imp.body.delete_mode).toBe('hard');
    const r = await admin.api.call('delete', `${F}/u_unused`, { reason: REASON });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ mode: 'deleted' });
    expect(await field('u_unused')).toBeUndefined();
    expect((await q(db, `SELECT 1 FROM audit_log WHERE action = 'register_field_delete' AND entity_id = 'gecol:u_unused' AND reason = $1`, [REASON])).length).toBe(1);
  });
  it('deactivates a column that held a value, keeps the value, and reactivates it', async () => {
    const r = await admin.api.call('delete', `${F}/v_amount`, { reason: 'Not needed any more' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ mode: 'deactivated' });
    expect(await field('v_amount')).toMatchObject({ is_active: false });
    expect((await q(db, `SELECT 1 FROM register_records WHERE data ? 'v_amount'`)).length).toBeGreaterThan(0);
    const back = await admin.api.call('patch', `${F}/v_amount`, { reason: REASON, is_active: true });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(await field('v_amount')).toMatchObject({ is_active: true });
  });
});

describe('protected columns', () => {
  it('can be renamed, reordered, moved and hidden, but not deleted, deactivated or retyped', async () => {
    const prot = (await screen()).fields.find((f) => f.is_system);
    expect(prot).toBeTruthy();
    const c = prot!.code as string;
    expect(prot!.system_reason).toBeTruthy();
    const ok = await admin.api.call('patch', `${F}/${c}`, { reason: REASON, label_en: 'Renamed protected', in_list: false, in_filter: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const del = await admin.api.call('delete', `${F}/${c}`, { reason: REASON });
    expect(del.status).toBe(409);
    expect(del.body).toMatchObject({ code: 'system_field' });
    const ty = await admin.api.call('patch', `${F}/${c}`, { reason: REASON, field_type: 'long_text' });
    expect(ty.status).toBe(409);
    expect(ty.body).toMatchObject({ code: 'system_field' });
    expect((await admin.api.call('patch', `${F}/${c}`, { reason: REASON, required: false })).status).toBe(409);
    expect((await admin.api.call('patch', `${F}/${c}`, { reason: REASON, is_active: false })).status).toBe(409);
    expect((await admin.api.call('get', `${F}/${c}/impact`)).body.delete_mode).toBe('blocked');
  });
});

describe('templates regenerate and an older file is read by its column codes', () => {
  const version = async (): Promise<number> => (await q<{ v: number }>(db, `SELECT current_version AS v FROM template_definitions WHERE template_id = 'TPL-GECOL'`))[0]!.v;
  it('adding a column issues a new template version; the old file is accepted with a summary; a type change refuses it', async () => {
    const v0 = await version();
    const dl = await downloadTemplate(admin.api, 'TPL-GECOL');
    expect((await add({ code: 't_extra', label_en: 'Extra after template', field_type: 'text' })).status).toBe(201);
    expect((await add({ code: 't_gone', label_en: 'Gone soon', field_type: 'text' })).status).toBe(201);
    const v1 = await version();
    expect(v1).toBeGreaterThan(v0);
    // a file made from v1 (with t_gone), then the column is removed and another is added
    const dl1 = await downloadTemplate(admin.api, 'TPL-GECOL');
    expect((await admin.api.call('delete', `${F}/t_gone`, { reason: REASON })).status).toBe(200);
    expect((await add({ code: 't_new', label_en: 'Brand new column', field_type: 'text' })).status).toBe(201);
    expect(await version()).toBeGreaterThan(v1);
    const buf = await fillTemplate(dl1.buffer, [{ 'Request No': `TOL-${Date.now()}`, 'Request Date': day('2026-01-05'), 'Gone soon': 'ignored value' }]).catch(() => null);
    if (buf) {
      const res = await uploadFile(t.entry.api, buf);
      expect([200, 202]).toContain(res.status);
      expect(res.body.file_template_version).toBe(v1);
      expect(res.body.older_template.removed_columns.map((c: { key: string }) => c.key)).toContain('t_gone');
      expect(res.body.older_template.added_columns.map((c: { key: string }) => c.key)).toContain('t_new');
    }
    const compat = (await q<{ c: Record<string, any> }>(db, `SELECT tpl_version_compat('TPL-GECOL', $1) AS c`, [v1]))[0]!.c;
    expect(compat).toMatchObject({ compatible: true, input_changes: [] });
    // the oldest file (before t_extra): still readable
    expect((await q<{ c: Record<string, any> }>(db, `SELECT tpl_version_compat('TPL-GECOL', $1) AS c`, [v0]))[0]!.c).toMatchObject({ compatible: true });
    void dl;
    // a change of meaning refuses the file
    const v2 = await version();
    expect((await admin.api.call('patch', `${F}/t_new`, { reason: REASON, field_type: 'email' })).status).toBe(200);
    expect(await version()).toBeGreaterThan(v2);
    const c2 = (await q<{ c: Record<string, any> }>(db, `SELECT tpl_version_compat('TPL-GECOL', $1) AS c`, [v2]))[0]!.c;
    expect(c2).toMatchObject({ compatible: false });
    expect(c2.input_changes).toEqual([expect.objectContaining({ key: 't_new', change: 'type_changed' })]);
  });
});

describe('default value of a column (0254)', () => {
  const dflt = (code: string, value: unknown, who: Actor = admin, headers: Record<string, string> = {}) => who.api.call('put', `${F}/${code}/default`, { value, reason: REASON }, headers);
  it('sets, serves to the form, validates, clears and is admin only', async () => {
    expect((await add({ code: 'c_dflt_text', label_en: 'Default text', field_type: 'text' })).status).toBe(201);
    expect((await add({ code: 'c_dflt_num', label_en: 'Default number', field_type: 'number' })).status).toBe(201);
    expect((await dflt('c_dflt_text', 'Tripoli', plain)).status).toBe(403);
    const ok = await dflt('c_dflt_text', 'Tripoli');
    expect(ok.status).toBe(200);
    expect(ok.body.default_value).toBe('Tripoli');
    expect((await field('c_dflt_text'))?.default_value).toBe('Tripoli');
    const defs = await admin.api.call('get', '/registers');
    expect(defs.status).toBe(200);
    const gecol = (defs.body.items as { register_key: string; fields: { code: string; default_value?: unknown }[] }[]).find((d) => d.register_key === 'gecol');
    expect(gecol?.fields.find((f) => f.code === 'c_dflt_text')?.default_value).toBe('Tripoli');
    expect((await dflt('c_dflt_num', 'not a number')).status).toBe(422);
    expect((await dflt('c_dflt_num', 12)).status).toBe(200);
    expect((await dflt('c_dflt_text', 'x', admin, { 'If-Match': '"999"' })).status).toBe(412);
    const clear2 = await dflt('c_dflt_text', null);
    expect(clear2.status).toBe(200);
    expect((await field('c_dflt_text'))?.default_value ?? null).toBeNull();
    // a record saved without the column stays without it: the server never applies the default
    const r = await rec({ pr_no: `GD-${Date.now()}`, request_date: '2026-01-05' });
    expect((r.data as Record<string, unknown>).c_dflt_num).toBeUndefined();
  });
});

describe('prefill from the latest record of the site (0776, B3)', () => {
  const prefill = (code: string, enabled: boolean, who: Actor = admin, headers: Record<string, string> = {}) => who.api.call('put', `${F}/${code}/prefill-from-last`, { enabled, reason: REASON }, headers);
  it('sets, serves to the form, is admin only and audited; the team columns are seeded on; the server never fills a record', async () => {
    expect((await add({ code: 'c_pfl_text', label_en: 'Prefill text', field_type: 'text' })).status).toBe(201);
    expect((await field('c_pfl_text'))?.prefill_from_last ?? false).toBe(false);
    expect((await prefill('c_pfl_text', true, plain)).status).toBe(403);
    const ok = await prefill('c_pfl_text', true);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.prefill_from_last).toBe(true);
    expect((await field('c_pfl_text'))?.prefill_from_last).toBe(true);
    const defs = await admin.api.call('get', '/registers');
    const gecol = (defs.body.items as { register_key: string; fields: { code: string; prefill_from_last?: boolean; type: string }[] }[]).find((d) => d.register_key === 'gecol');
    expect(gecol?.fields.find((f) => f.code === 'c_pfl_text')?.prefill_from_last).toBe(true);
    // the team columns (external_team) are seeded on by the migration (procurement.team_id is one)
    const seeded = await q<{ ok: boolean }>(db, `SELECT prefill_from_last AS ok FROM register_fields WHERE register_key = 'procurement' AND code = 'team_id'`);
    expect(seeded[0]?.ok).toBe(true);
    // If-Match guards a stale read
    expect((await prefill('c_pfl_text', false, admin, { 'If-Match': '"999"' })).status).toBe(412);
    expect((await prefill('c_pfl_text', false)).status).toBe(200);
    expect((await field('c_pfl_text'))?.prefill_from_last ?? false).toBe(false);
    // audited
    const audit = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'register_field_prefill' AND entity_id = 'gecol:c_pfl_text'`);
    expect(audit[0]!.n).toBeGreaterThanOrEqual(2);
    // a record saved without the column stays without it: the server never applies the prefill
    const r = await rec({ pr_no: `GP-${Date.now()}`, request_date: '2026-01-05' });
    expect((r.data as Record<string, unknown>).c_pfl_text).toBeUndefined();
  });
});

describe('warn about a duplicate number per column (8005, C3-19)', () => {
  const warn = (code: string, enabled: boolean, who: Actor = admin, headers: Record<string, string> = {}) => who.api.call('put', `${F}/${code}/warn-duplicates`, { enabled, reason: REASON }, headers);
  const check = (code: string, value: string) => admin.api.call('get', `/registers/gecol/duplicate-check?field=${code}&value=${encodeURIComponent(value)}`);
  it('is a flag of a text column: admin only, audited, stale version refused, served to the form, and the check follows it', async () => {
    expect((await add({ code: 'c_dup_text', label_en: 'Dup text', field_type: 'text' })).status).toBe(201);
    expect((await field('c_dup_text'))?.warn_duplicates ?? false).toBe(false);
    // off: the check refuses the column
    expect((await check('c_dup_text', 'X1')).status).toBe(422);
    expect((await warn('c_dup_text', true, plain)).status).toBe(403);
    const ok = await warn('c_dup_text', true);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.warn_duplicates).toBe(true);
    expect((await field('c_dup_text'))?.warn_duplicates).toBe(true);
    const defs = await admin.api.call('get', '/registers');
    const gecol = (defs.body.items as { register_key: string; fields: { code: string; warn_duplicates?: boolean }[] }[]).find((d) => d.register_key === 'gecol');
    expect(gecol?.fields.find((f) => f.code === 'c_dup_text')?.warn_duplicates).toBe(true);
    // on: the check answers, and a record saved with the same value warns (never errors)
    expect((await check('c_dup_text', 'X1')).status).toBe(200);
    const first = await rec({ pr_no: `GW-${Date.now()}`, request_date: '2026-01-05', c_dup_text: 'SAME-77' });
    expect(first.entity_id ?? first.id).toBeTruthy();
    // the check reads current records: the fixture record is made current (approving it needs every required column filled by earlier cases)
    await db.query('UPDATE register_records SET is_current = true WHERE id = $1', [first.id]);
    expect((await check('c_dup_text', ' same-77 ')).body.count).toBeGreaterThanOrEqual(1);
    // If-Match guards a stale read; audited
    expect((await warn('c_dup_text', false, admin, { 'If-Match': '"999"' })).status).toBe(412);
    const audit = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'register_field_warn_duplicates' AND entity_id = 'gecol:c_dup_text'`);
    expect(audit[0]!.n).toBeGreaterThanOrEqual(1);
    expect((await warn('c_dup_text', false)).status).toBe(200);
    expect((await check('c_dup_text', 'X1')).status).toBe(422);
  });
  it('only a text column can be switched on; the seeded numbers are on', async () => {
    expect((await add({ code: 'c_dup_num', label_en: 'Dup number', field_type: 'number' })).status).toBe(201);
    expect((await warn('c_dup_num', true)).status).toBe(422);
    const seeded = await q<{ code: string }>(db, `SELECT register_key || '.' || code AS code FROM register_fields WHERE warn_duplicates AND register_key IN ('procurement', 'gecol', 'car_dispatcher', 'tools_equipment', 'invoices') ORDER BY 1`);
    const have = seeded.map((r) => r.code);
    for (const k of ['procurement.pr_no', 'procurement.po_wo_no', 'gecol.pr_no']) expect(have).toContain(k);
  });
});

describe('structure by template (0560): the Structure sheet, the proposal, the review and the approval', () => {
  const SP = '/structure-proposals';
  let second: Actor;
  const sheetOf = async (): Promise<{ wb: Awaited<ReturnType<typeof import('./tpl-helpers').load>>; ws: import('exceljs').Worksheet }> => {
    const { load } = await import('./tpl-helpers');
    const dl = await downloadTemplate(admin.api, 'TPL-GECOL');
    expect(dl.status).toBe(200);
    const wb = await load(dl.buffer);
    return { wb, ws: wb.getWorksheet('Structure') as import('exceljs').Worksheet };
  };
  const rowOf = (ws: import('exceljs').Worksheet, code: string): number => {
    let at = 0;
    ws.eachRow((r, n) => { if (n > 1 && String(r.getCell(1).value) === code) at = n; });
    return at;
  };
  const upload = async (wb: import('exceljs').Workbook, who: Actor = admin, reasonText = 'Rename and add from Excel') => {
    const buffer = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const t2 = who.api.raw('post', `${SP}/upload`);
    if (who.api.csrf) t2.set('X-CSRF-Token', who.api.csrf);
    return t2.field('reason', reasonText).attach('file', buffer, { filename: 'edited.xlsx', contentType: 'application/octet-stream' });
  };
  const version = async (): Promise<number> => Number((await q(db, `SELECT current_version FROM template_definitions WHERE template_id = 'TPL-GECOL'`))[0]!.current_version);

  beforeAll(async () => { second = await plainAdmin(app, db, true); });

  it('the Structure sheet is in the download of who may edit the columns, with one row per column, and not in the download of others', async () => {
    const { ws } = await sheetOf();
    expect(ws).toBeTruthy();
    expect(String(ws.getRow(1).getCell(1).value)).toBe('Code');
    const fields = (await screen()).fields;
    expect(ws.actualRowCount - 1).toBeGreaterThanOrEqual(fields.length);
    expect(rowOf(ws, 'c_text')).toBeGreaterThan(1);
    const { load } = await import('./tpl-helpers');
    const other = await downloadTemplate(t.entry.api, 'TPL-GECOL');
    if (other.status === 200) expect((await load(other.buffer)).getWorksheet('Structure')).toBeUndefined();
  });

  it('an upload makes a proposal and writes nothing to the register; nobody else can upload', async () => {
    const { wb, ws } = await sheetOf();
    const r = rowOf(ws, 'c_text');
    ws.getCell(r, 2).value = 'Renamed from Excel';
    const add = ws.actualRowCount + 1;
    ws.getCell(add, 1).value = 'x_from_sheet';
    ws.getCell(add, 2).value = 'Added from Excel';
    ws.getCell(add, 4).value = 'text';
    const before = await field('c_text');
    expect((await upload(wb, plain)).status).toBe(403);
    const res = await upload(wb);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.status).toBe('pending');
    expect(res.body.blocked_count).toBe(0);
    expect(res.body.summary).toMatchObject({ rename: 1, add: 1 });
    expect((await field('c_text'))?.label_en).toBe(before?.label_en);
    expect(await field('x_from_sheet')).toBeUndefined();
    expect((await q(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'structure_proposal_submit'`))[0]!.n).toBeGreaterThan(0);
  });

  it('a sheet with no change is refused, and a file without the sheet is refused', async () => {
    const { wb } = await sheetOf();
    const same = await upload(wb);
    expect(same.status).toBe(422);
    wb.removeWorksheet('Structure');
    const none = await upload(wb);
    expect(none.status).toBe(422);
    expect(none.body.reason ?? none.body.extra?.reason).toBe('structure_missing');
  });

  it('the approval applies the items through the column doors, issues a new template version and lists the proposal as applied', async () => {
    const list = await admin.api.call('get', `${SP}?status=pending`);
    expect(list.status).toBe(200);
    const p = (list.body.items as Record<string, any>[]).find((x) => x.summary?.add === 1);
    expect(p).toBeTruthy();
    const v0 = await version();
    expect((await plain.api.call('post', `${SP}/${p!.id}/decision`, { action: 'approve', note: 'ok go' })).status).toBe(403);
    const ok = await admin.api.call('post', `${SP}/${p!.id}/decision`, { action: 'approve', note: 'Reviewed the differences' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('applied');
    expect((await field('c_text'))?.label_en).toBe('Renamed from Excel');
    expect(await field('x_from_sheet')).toMatchObject({ type: 'text', label_en: 'Added from Excel' });
    expect(await version()).toBeGreaterThan(v0);
    expect((await admin.api.call('post', `${SP}/${p!.id}/decision`, { action: 'approve', note: 'again please' })).status).toBe(409);
  });

  it('hiding a column needs a second System Admin, and the approval needs the step-up', async () => {
    const { wb, ws } = await sheetOf();
    ws.getCell(rowOf(ws, 'x_from_sheet'), 13).value = 'No';
    const res = await upload(wb);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.needs_two_people).toBe(true);
    const id = res.body.id as string;
    expect((await admin.api.call('post', `${SP}/${id}/decision`, { action: 'approve', note: 'my own proposal' })).status).toBe(403);
    expect((await noStep.api.call('post', `${SP}/${id}/decision`, { action: 'approve', note: 'no step up' })).status).toBe(401);
    const ok = await second.api.call('post', `${SP}/${id}/decision`, { action: 'approve', note: 'Second admin approves' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await field('x_from_sheet'))?.is_active).toBe(false);
  });

  it('a rejection needs a note; a blocked item (a system column is hidden) disables the approval; the differences download as .xlsx', async () => {
    const sys = (await screen()).fields.find((f) => f.is_system && f.is_active);
    expect(sys).toBeTruthy();
    const { wb, ws } = await sheetOf();
    ws.getCell(rowOf(ws, sys!.code), 13).value = 'No';
    const res = await upload(wb);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.blocked_count).toBe(1);
    const id = res.body.id as string;
    expect((await second.api.call('post', `${SP}/${id}/decision`, { action: 'approve', note: 'try it anyway' })).status).toBe(409);
    expect((await second.api.call('post', `${SP}/${id}/decision`, { action: 'reject' })).status).toBe(422);
    const dl = await (await import('./tpl-helpers')).getBinary(second.api, `${SP}/${id}/differences`);
    expect(dl.status).toBe(200);
    expect(dl.buffer.subarray(0, 2).toString()).toBe('PK');
    const rj = await second.api.call('post', `${SP}/${id}/decision`, { action: 'reject', note: 'A system column stays visible' });
    expect(rj.status).toBe(200);
    expect(rj.body.status).toBe('rejected');
    expect((await field(sys!.code))?.is_active).toBe(true);
  });

  it('an applied proposal is undone by a proposal of its own that goes through the same approval', async () => {
    const applied = (await admin.api.call('get', `${SP}?status=applied`)).body.items as Record<string, any>[];
    const rename = applied.find((x) => x.summary?.rename === 1 && x.summary?.add === 1);
    expect(rename).toBeTruthy();
    const rv = await admin.api.call('post', `${SP}/${rename!.id}/revert`, { reason: 'Back to the earlier names' });
    expect(rv.status, JSON.stringify(rv.body)).toBe(201);
    expect(rv.body.reverts_id).toBe(rename!.id);
    expect((await second.api.call('post', `${SP}/${rv.body.id}/decision`, { action: 'approve', note: 'Undo reviewed' })).status).toBe(200);
    expect((await field('c_text'))?.label_en).not.toBe('Renamed from Excel');
    expect((await admin.api.call('get', `${SP}/${rename!.id}`)).body.status).toBe('reverted');
  });

  it('the rules (0562): everyone reads them; a change needs a reason, If-Match and the step-up; the size limit, the second person and the notices follow them', async () => {
    const PO = '/settings/structure-policy';
    const pol = await admin.api.call('get', PO);
    expect(pol.status).toBe(200);
    expect(pol.body).toMatchObject({ who_proposes: 'fields_editors', who_approves: 'admins', two_person: 'risky_only', max_items: 200, notify_approvers: true, notify_proposer: true });
    expect((await plain.api.call('get', PO)).status).toBe(200);
    const ifm = (v: number) => ({ 'If-Match': `"${v}"` });
    expect((await plain.api.call('put', PO, { reason: 'try it', max_items: 5 }, ifm(pol.body.version))).status).toBe(403);
    expect((await noStep.api.call('put', PO, { reason: 'no step up', max_items: 5 }, ifm(pol.body.version))).status).toBe(401);
    expect((await admin.api.call('put', PO, { reason: 'bad value', two_person: 'never' }, ifm(pol.body.version))).status).toBe(422);
    expect((await admin.api.call('put', PO, { reason: 'bad size', max_items: 501 }, ifm(pol.body.version))).status).toBe(422);
    const one = await admin.api.call('put', PO, { reason: 'one item only', max_items: 1, two_person: 'always' }, ifm(pol.body.version));
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body).toMatchObject({ max_items: 1, two_person: 'always' });
    expect((await admin.api.call('put', PO, { reason: 'stale version', max_items: 2 }, ifm(pol.body.version))).status).toBe(412);
    expect((await admin.api.call('put', PO, { reason: 'same again', max_items: 1 }, ifm(one.body.version))).status).toBe(409);
    expect((await q(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'structure_policy_update'`))[0]!.n).toBeGreaterThan(0);
    try {
      const two = await admin.api.call('post', SP, { register_key: 'gecol', reason: 'two items', rows: [{ code: 'x_pol_a', label_en: 'Pol A', type: 'text' }, { code: 'x_pol_b', label_en: 'Pol B', type: 'text' }] });
      expect(two.status).toBe(422);
      const mk = await admin.api.call('post', SP, { register_key: 'gecol', reason: 'one item', rows: [{ code: 'x_pol_a', label_en: 'Pol A', type: 'text' }] });
      expect(mk.status, JSON.stringify(mk.body)).toBe(201);
      expect(mk.body.needs_two_people).toBe(true);
      expect((await admin.api.call('post', `${SP}/${mk.body.id}/decision`, { action: 'approve', note: 'my own proposal' })).status).toBe(403);
      const rj = await second.api.call('post', `${SP}/${mk.body.id}/decision`, { action: 'reject', note: 'Not needed for now' });
      expect(rj.status).toBe(200);
      const kinds = (await q(db, `SELECT kind FROM notifications WHERE kind IN ('structure_proposal', 'structure_decision')`)).map((x) => x.kind as string);
      expect(kinds).toEqual(expect.arrayContaining(['structure_proposal', 'structure_decision']));
    } finally {
      const cur = await admin.api.call('get', PO);
      await admin.api.call('put', PO, { reason: 'restore the defaults', max_items: 200, two_person: 'risky_only' }, ifm(cur.body.version));
    }
  });

  it('alternative names (0640): they travel through the sheet and a proposal, are stored on the column, and the data upload accepts them as the header', async () => {
    const { wb, ws } = await sheetOf();
    const head: Record<string, number> = {};
    ws.getRow(1).eachCell((c, n) => { head[String(c.value)] = n; });
    expect(head['Import aliases']).toBeGreaterThan(0);
    const add = ws.actualRowCount + 1;
    ws.getCell(add, 1).value = 'x_alias_col';
    ws.getCell(add, 2).value = 'Alias test column';
    ws.getCell(add, 4).value = 'text';
    ws.getCell(add, head['Import aliases']!).value = 'Other name; Remarks ; Other name';
    const res = await upload(wb);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await field('x_alias_col')).toBeUndefined();
    const ok = await admin.api.call('post', `${SP}/${res.body.id}/decision`, { action: 'approve', note: 'aliases' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await field('x_alias_col'))?.import_aliases).toEqual(['Other name', 'Remarks']);
    // the next download carries them in the Structure sheet, and a header written as an alias passes the header check; any other name does not
    const again = await sheetOf();
    expect(String(again.ws.getCell(rowOf(again.ws, 'x_alias_col'), head['Import aliases']!).value)).toBe('Other name; Remarks');
    const data = again.wb.getWorksheet('Data') as import('exceljs').Worksheet;
    let col = 0;
    data.getRow(1).eachCell((c, n) => { if (String(c.value) === 'Alias test column') col = n; });
    expect(col).toBeGreaterThan(0);
    const send = async () => {
      const buffer = Buffer.from((await again.wb.xlsx.writeBuffer()) as ArrayBuffer);
      const t2 = admin.api.raw('post', '/import-batches');
      if (admin.api.csrf) t2.set('X-CSRF-Token', admin.api.csrf);
      return t2.field('template_id', 'TPL-GECOL').attach('file', buffer, { filename: 'alias.xlsx', contentType: 'application/octet-stream' });
    };
    data.getCell(1, col).value = ' remarks ';
    const viaAlias = await send();
    expect(viaAlias.body.code, JSON.stringify(viaAlias.body)).not.toBe('template_rejected');
    data.getCell(1, col).value = 'Some other name';
    const bad = await send();
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('template_rejected');
  });
});

describe('hide a column with a recorded reason (DAY1-50 phase 2, migration 9418)', () => {
  it('stores why, when and who, keeps the values, restores the switches and refuses the wrong states', async () => {
    const code = `h_${Date.now().toString(36).slice(-6)}`;
    expect((await add({ code, label_en: 'Hide me', type: 'text' })).status).toBe(201);
    const before = await field(code);
    const bad = await admin.api.call('post', `${F}/${code}/hide`, { reason: 'x' });
    expect(bad.status).toBe(422);
    expect((await plain.api.call('post', `${F}/${code}/hide`, { reason: REASON })).status).toBe(403);
    const hid = await admin.api.call('post', `${F}/${code}/hide`, { reason: 'Not used on site any more' }, { 'If-Match': `"${before!.version}"` });
    expect(hid.status, JSON.stringify(hid.body)).toBe(200);
    expect(hid.body).toMatchObject({ code, hidden: true });
    expect(await field(code)).toMatchObject({ is_active: true, in_list: false, in_filter: false, in_export: false, hidden_reason: 'Not used on site any more' });
    expect((await field(code))!.hidden_at).toBeTruthy();
    expect((await admin.api.call('post', `${F}/${code}/hide`, { reason: REASON })).status).toBe(422);
    expect((await admin.api.call('post', `${F}/${code}/hide`, { reason: REASON }, { 'If-Match': '"1"' })).status).toBe(412);
    const audit = await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'register_field_hide' AND entity_id = $1`, [`gecol:${code}`]);
    expect(audit[0]!.n).toBe(1);
    const show = await admin.api.call('post', `${F}/${code}/unhide`, { reason: 'Needed again for the audit' });
    expect(show.status, JSON.stringify(show.body)).toBe(200);
    expect(await field(code)).toMatchObject({ in_list: before!.in_list, in_filter: before!.in_filter, in_export: before!.in_export, hidden_reason: null, hidden_at: null });
    expect((await admin.api.call('post', `${F}/${code}/unhide`, { reason: REASON })).status).toBe(422);
  });
  it('clears the hide record when a visibility switch is turned back on through the ordinary edit', async () => {
    const code = `h2_${Date.now().toString(36).slice(-5)}`;
    expect((await add({ code, label_en: 'Hide me too', type: 'text' })).status).toBe(201);
    expect((await admin.api.call('post', `${F}/${code}/hide`, { reason: REASON })).status).toBe(200);
    const f = await field(code);
    expect((await admin.api.call('patch', `${F}/${code}`, { reason: REASON, in_list: true }, { 'If-Match': `"${f!.version}"` })).status).toBe(200);
    expect(await field(code)).toMatchObject({ in_list: true, hidden_reason: null, hidden_at: null });
  });
});

describe('staged removal of a column (DAY1-50 phase 3, migration 9419)', () => {
  it('schedules from a deactivated column, waits out the grace period, retires and keeps every value', async () => {
    const code = `r_${Date.now().toString(36).slice(-6)}`;
    expect((await add({ code, label_en: 'Remove me', type: 'text' })).status).toBe(201);
    const R = `${F}/${code}/removal`;
    expect((await admin.api.call('post', R, { reason: REASON })).status).toBe(422);                      // still active
    expect((await admin.api.call('post', `${F}/pr_no/removal`, { reason: REASON })).status).toBe(409);   // protected
    expect((await plain.api.call('post', R, { reason: REASON })).status).toBe(403);
    const f0 = await field(code);
    expect((await admin.api.call('patch', `${F}/${code}`, { reason: REASON, is_active: false }, { 'If-Match': `"${f0!.version}"` })).status).toBe(200);
    expect((await admin.api.call('post', R, { reason: 'x' })).status).toBe(422);
    expect((await admin.api.call('post', R, { reason: REASON, grace_days: 0 })).status).toBe(422);
    const sch = await admin.api.call('post', R, { reason: 'Not used on site any more', grace_days: 7 });
    expect(sch.status, JSON.stringify(sch.body)).toBe(200);
    expect(await field(code)).toMatchObject({ removal_state: 'pending', removal_reason: 'Not used on site any more' });
    expect((await admin.api.call('post', R, { reason: REASON })).status).toBe(422);                      // already pending
    expect((await admin.api.call('post', `${R}/finish`, { reason: REASON })).status).toBe(422);          // grace period running
    expect((await admin.api.call('delete', R, { reason: 'Keep it for now' })).status).toBe(200);
    expect(await field(code)).toMatchObject({ removal_state: 'none', removal_due_at: null });
    expect((await admin.api.call('post', R, { reason: REASON, grace_days: 1 })).status).toBe(200);
    await db.query(`UPDATE register_fields SET removal_due_at = now() - interval '1 minute' WHERE register_key = 'gecol' AND code = $1`, [code]);
    const fin = await admin.api.call('post', `${R}/finish`, { reason: 'The grace period is over' });
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    expect(fin.body).toMatchObject({ state: 'retired' });
    expect(await field(code)).toMatchObject({ removal_state: 'retired', in_list: false, in_template: false, is_active: false });
    expect((await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action LIKE 'register_field_removal_%'`, [`gecol:${code}`]))[0]!.n).toBe(3);
    expect((await admin.api.call('post', R, { reason: REASON })).status).toBe(422);                      // already removed
    const back = await field(code);
    expect((await admin.api.call('patch', `${F}/${code}`, { reason: REASON, is_active: true }, { 'If-Match': `"${back!.version}"` })).status).toBe(200);
    expect(await field(code)).toMatchObject({ removal_state: 'none', is_active: true });
  });
});
