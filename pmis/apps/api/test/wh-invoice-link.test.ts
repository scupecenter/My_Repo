import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDbR3w } from './helpers';
import { G, Team, createRec, patch, recPath, regCell, team } from './reg-helpers';
import { actor } from './wf-helpers';

/**
 * Contract 0.15.3700 (migration 3700, R-3 5a): the supplier invoice of a warehouse receipt is a declared link to the Invoices register.
 * Own database (TEST_DATABASE_URL_R3W): the suite turns the rule warehouse.invoice_link_required on.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Awaited<ReturnType<typeof loggedIn>>;
let inv: Team;
let wh: Awaited<ReturnType<typeof actor>>;
let invoice: string;
const R = 1;
let n = 0;

const receipt = async (): Promise<{ id: string; version: number; register_record_id: string }> => {
  n += 1;
  const m = await wh.api.call('post', '/warehouse/movements', {
    record_type: 'pl', doc_no: `PL-R3W-${n}`, doc_date: '2026-01-10', txn_status: 'Approved',
    lines: [{ item_id: (await db.query(`SELECT id FROM warehouse_items WHERE is_active ORDER BY code LIMIT 1`)).rows[0].id, qty: 1 }],
  });
  expect(m.status, JSON.stringify(m.body)).toBe(201);
  const rec = await wh.api.call('get', recPath('warehouse', m.body.register_record_id));
  return { id: rec.body.id, version: rec.body.version, register_record_id: m.body.register_record_id };
};

const rule = async (on: boolean): Promise<void> => {
  const res = await admin.call('put', '/settings/register-rules/warehouse', { rules: { invoice_link_required: on }, reason: 'R-3 W test' });
  expect(res.status).toBe(200);
};

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_R3W });
  db = await superDbR3w();
  admin = await loggedIn(app, await makeAdmin(db));
  inv = await team(app, db, 'invoices', 'invoices', R);
  wh = await actor(app, db, { level: 'entry', grants: G('warehouse', 'view', 'create', 'edit'), regions: [R], modules: null });
  await regCell(db, 'warehouse', R, 'entry', { user: [wh.user.id] });
  const created = await createRec(inv, { invoice_no: 'INV-R3W-1', invoice_date: '2026-11-20', amount: 500 });
  invoice = created.entity_id as string;
}, 300000);
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('warehouse receipt names its supplier invoice', () => {
  it('declares the link, with the check off until the orphan report passes', async () => {
    const l = await db.query(`SELECT target_register, same_site, enforce FROM register_links WHERE register_key = 'warehouse' AND field_code = 'invoice_record_id'`);
    expect(l.rows[0]).toEqual({ target_register: 'invoices', same_site: false, enforce: false });
  });

  it('reads invoice_no from the linked invoice and refuses an unknown invoice and a non-id', async () => {
    const r = await receipt();
    const ok = await patch(wh.api, 'warehouse', r.id, r.version, { data: { invoice_record_id: invoice, invoice_no: 'TYPED-AGAINST' } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.invoice_record_id).toBe(invoice);
    expect(ok.body.data.invoice_no).toBe('INV-R3W-1');
    const r2 = await receipt();
    const bad = await patch(wh.api, 'warehouse', r2.id, r2.version, { data: { invoice_record_id: '00000000-0000-4000-8000-000000000000' } });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain('invoice_not_found');
    const junk = await patch(wh.api, 'warehouse', r2.id, r2.version, { data: { invoice_record_id: 'nope' } });
    expect(junk.status).toBe(422);
    expect(JSON.stringify(junk.body)).toContain('invalid');
  });

  it('counts the link as the invoice number in the inbound completeness', async () => {
    const r = await receipt();
    const ok = await patch(wh.api, 'warehouse', r.id, r.version, { data: { invoice_record_id: invoice, shipment_no: 'SH-1', bol_awb_no: 'BL-1' } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.inbound_status).toBe('complete');
  });

  it('is required only while the Settings rule is on', async () => {
    const r = await receipt();
    await rule(true);
    const refused = await patch(wh.api, 'warehouse', r.id, r.version, { data: { remark: 'no invoice yet' } });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('invoice_link_required');
    const named = await patch(wh.api, 'warehouse', r.id, r.version, { data: { remark: 'with invoice', invoice_record_id: invoice } });
    expect(named.status, JSON.stringify(named.body)).toBe(200);
    await rule(false);
  });

  it('lists the rule in Settings > Register rules', async () => {
    const res = await admin.call('get', '/settings/register-rules');
    expect((res.body.catalogue as { register_key: string; key: string }[]).map((c) => `${c.register_key}.${c.key}`)).toContain('warehouse.invoice_link_required');
  });
});
