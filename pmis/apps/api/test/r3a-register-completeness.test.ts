import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDbR3a } from './helpers';
import { G, PROC, Team, approveAll, createRec, recPath, regCell, team } from './reg-helpers';
import { partyWithContract } from './p4b-helpers';
import { actor } from './wf-helpers';

/**
 * Contract 0.15.3670 (migration 3670, R-3 group A). Own database (TEST_DATABASE_URL_R3A): the suite turns the three new register rules on.
 * Procurement supplier company and the invoice that reads it, the incident authority fields, the change impact fields, and the rules in Settings.
 */
let app: NestExpressApplication;
let db: PgClient;
let proc: Team;
let inv: Team;
let inc: Team;
let chg: Team;
let supplier: string;
let admin: Awaited<ReturnType<typeof loggedIn>>;

const OK_INV = { invoice_no: 'INV-R3A', invoice_date: '2026-11-20', amount: 900 };
const OK_INC = { incident_date: '2026-11-20', incident_type: 'Theft', severity: 'Major', description: 'Cable theft', injured_count: 0 };
const OK_CHG = { change_id: 'CHG-R3A', change_type: 'Suspension', request_date: '2026-11-20' };

let exec: string;
const order = (data: Record<string, unknown>) => proc.entry.api.call('post', recPath('procurement'), { site_id: proc.site.id, data: { ...PROC, ...data }, external_party_id: exec });

const rule = async (register: string, key: string, on: boolean): Promise<void> => {
  const res = await admin.call('put', `/settings/register-rules/${register}`, { rules: { [key]: on }, reason: 'R-3 A test' });
  expect(res.status).toBe(200);
};

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_R3A });
  db = await superDbR3a();
  const REGION = 6;
  admin = await loggedIn(app, await makeAdmin(db));
  inv = await team(app, db, 'invoices', 'invoices', REGION);
  proc = await team(app, db, 'procurement', 'procurement', REGION);
  inc = await team(app, db, 'incidents', 'incidents', REGION);
  chg = await team(app, db, 'change_control', 'change_control', REGION);
  supplier = await partyWithContract(db, { name: 'R3A Supplier Co' });
  exec = await partyWithContract(db, { name: 'R3A Team Co' });
  const both = await actor(app, db, { level: 'entry', grants: [...G('invoices', 'view', 'create', 'edit'), ...G('procurement', 'view')], regions: [REGION], modules: null });
  await regCell(db, 'invoices', REGION, 'entry', { user: [both.user.id] });
  await regCell(db, 'procurement', REGION, 'review', { user: [both.user.id] });
  inv = { ...inv, entry: both };
}, 300000);
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('procurement supplier company', () => {
  it('accepts an active company, refuses an unknown one and a non-id', async () => {
    expect((await order({ pr_no: 'PR-R3A1', supplier_party_id: supplier })).status).toBe(201);
    const bad = await order({ pr_no: 'PR-R3A2', supplier_party_id: '00000000-0000-4000-8000-000000000000' });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain('unknown_company');
    const junk = await order({ pr_no: 'PR-R3A3', supplier_party_id: 'not-an-id' });
    expect(junk.status).toBe(422);
    expect(JSON.stringify(junk.body)).toContain('invalid');
  });

  it('lists the supplier options for a Procurement viewer', async () => {
    const res = await proc.entry.api.call('get', '/registers/procurement/supplier-options');
    expect(res.status).toBe(200);
    expect((res.body.items as { id: string }[]).some((i) => i.id === supplier)).toBe(true);
  });

  it('is required only while the Settings rule is on', async () => {
    expect((await order({ pr_no: 'PR-R3A4' })).status).toBe(201);
    await rule('procurement', 'supplier_required', true);
    const refused = await order({ pr_no: 'PR-R3A5' });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('supplier_required');
    await rule('procurement', 'supplier_required', false);
  });
});

describe('invoice reads the supplier of its order', () => {
  it('fills an empty supplier from the order and lets a typed supplier win', async () => {
    const o = await createRec({ ...proc, site: inv.site }, { ...PROC, pr_no: 'PR-R3A6', po_wo_no: 'PO-R3A6', po_wo_date: '2026-01-06', supplier_party_id: supplier }, { external_party_id: await partyWithContract(db, { name: 'R3A Executing Co' }) });
    const order = (await approveAll({ ...proc, site: inv.site }, o.id, o.version)).entity_id as string;
    const filled = await inv.entry.api.call('post', recPath('invoices'), { site_id: inv.site.id, data: { ...OK_INV, procurement_record_id: order } });
    expect(filled.status).toBe(201);
    expect(filled.body.data.supplier_party_id).toBe(supplier);
    expect(filled.body.data.supplier).toBe('R3A Supplier Co');
    const other = await partyWithContract(db, { name: 'R3A Other Co' });
    const typed = await inv.entry.api.call('post', recPath('invoices'), { site_id: inv.site.id, data: { ...OK_INV, invoice_no: 'INV-R3B', procurement_record_id: order, supplier_party_id: other } });
    expect(typed.status).toBe(201);
    expect(typed.body.data.supplier_party_id).toBe(other);
  });
});

describe('incident authority fields', () => {
  it('needs reportable = yes for a notification date and refuses a date before the incident', async () => {
    const notReportable = await inc.entry.api.call('post', recPath('incidents'), { site_id: inc.site.id, data: { ...OK_INC, authority_notified_date: '2026-11-21' } });
    expect(notReportable.status).toBe(422);
    expect(JSON.stringify(notReportable.body)).toContain('not_reportable');
    const before = await inc.entry.api.call('post', recPath('incidents'), { site_id: inc.site.id, data: { ...OK_INC, reportable: true, authority_notified_date: '2026-11-19' } });
    expect(before.status).toBe(422);
    expect(JSON.stringify(before.body)).toContain('before_incident');
    const ok = await inc.entry.api.call('post', recPath('incidents'), { site_id: inc.site.id, data: { ...OK_INC, reportable: true, authority_notified_date: '2026-11-21' } });
    expect(ok.status).toBe(201);
  });

  it('declares the contractor link and asks for the answer only while the Settings rule is on', async () => {
    const link = await db.query(`SELECT target_register, target_record_type, enforce FROM register_links WHERE register_key = 'incidents' AND field_code = 'contractor_record_id'`);
    expect(link.rows[0]).toEqual({ target_register: 'contractors', target_record_type: 'company', enforce: false });
    await rule('incidents', 'reportable_required', true);
    const refused = await inc.entry.api.call('post', recPath('incidents'), { site_id: inc.site.id, data: OK_INC });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('reportable_required');
    expect((await inc.entry.api.call('post', recPath('incidents'), { site_id: inc.site.id, data: { ...OK_INC, reportable: false } })).status).toBe(201);
    await rule('incidents', 'reportable_required', false);
  });
});

describe('change impact', () => {
  it('takes cost and whole days, and needs both only while the Settings rule is on', async () => {
    const frac = await chg.entry.api.call('post', recPath('change_control'), { site_id: chg.site.id, data: { ...OK_CHG, change_id: 'CHG-R3A1', cost_impact: 1200.5, time_impact_days: 2.5 } });
    expect(frac.status).toBe(422);
    expect(JSON.stringify(frac.body)).toContain('whole_days');
    expect((await chg.entry.api.call('post', recPath('change_control'), { site_id: chg.site.id, data: { ...OK_CHG, change_id: 'CHG-R3A2', cost_impact: 1200.5, time_impact_days: 3 } })).status).toBe(201);
    await rule('change_control', 'impact_required', true);
    const refused = await chg.entry.api.call('post', recPath('change_control'), { site_id: chg.site.id, data: { ...OK_CHG, change_id: 'CHG-R3A3' } });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('impact_required');
    await rule('change_control', 'impact_required', false);
  });
});

describe('fields and Settings', () => {
  it('lists the new fields, the three rules and the insurance expiry radar entry (off)', async () => {
    const f = await db.query(`SELECT register_key, code FROM register_fields WHERE (register_key, code) IN (('procurement','supplier_party_id'),('gecol','account_no'),('contractors','insurance_expiry'),('incidents','reportable'),('incidents','authority_notified_date'),('change_control','cost_impact'),('change_control','time_impact_days'))`);
    expect(f.rowCount).toBe(7);
    const res = await admin.call('get', '/settings/register-rules');
    expect((res.body.catalogue as { register_key: string; key: string }[]).map((c) => `${c.register_key}.${c.key}`)).toEqual(
      expect.arrayContaining(['procurement.supplier_required', 'incidents.reportable_required', 'change_control.impact_required']));
    const radar = await db.query(`SELECT st.value -> 'registers' AS regs FROM settings st WHERE key = 'expiry.radar'`);
    expect(JSON.stringify(radar.rows[0]?.regs)).toContain('insurance_expiry');
    expect(JSON.stringify(radar.rows[0]?.regs)).toContain('"enabled": false');
  });
});
