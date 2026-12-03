import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, Team, approveAll, createRec, patch, recPath, regCell, team } from './reg-helpers';
import { partyWithContract } from './p4b-helpers';
import { actor } from './wf-helpers';

/** Migration 1021 (S5): payment terms on the Procurement record fill the due date of its invoices when it is empty. */
let app: NestExpressApplication;
let db: PgClient;
let inv: Team;
let order45: string;
let orderNone: string;

const OK = { invoice_date: '2026-11-20', amount: 900 };
const create = (t: Team, data: Record<string, unknown>) => t.entry.api.call('post', recPath('invoices'), { site_id: t.site.id, data });

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const REGION = 6;
  inv = await team(app, db, 'invoices', 'invoices', REGION);
  const proc = await team(app, db, 'procurement', 'procurement', REGION);
  const party = await partyWithContract(db, { scopes: ['CW'] });
  const mk = async (data: Record<string, unknown>) => {
    const o = await createRec({ ...proc, site: inv.site }, { ...PROC, po_wo_date: '2026-01-06', ...data }, { external_party_id: party });
    return (await approveAll({ ...proc, site: inv.site }, o.id, o.version)).entity_id as string;
  };
  order45 = await mk({ pr_no: 'PR-T45', po_wo_no: 'PO-T45', payment_terms_days: 45 });
  orderNone = await mk({ pr_no: 'PR-T00', po_wo_no: 'PO-T00' });
  const both = await actor(app, db, { level: 'entry', grants: [...G('invoices', 'view', 'create', 'edit'), ...G('procurement', 'view')], regions: [REGION], modules: null });
  await regCell(db, 'invoices', REGION, 'entry', { user: [both.user.id] });
  await regCell(db, 'procurement', REGION, 'review', { user: [both.user.id] });
  inv = { ...inv, entry: both };
});
afterAll(async () => {
  await db.end();
});

describe('payment terms', () => {
  it('fills the due date from the received date plus the terms, or the invoice date when not received', async () => {
    const a = await create(inv, { ...OK, invoice_no: 'INV-T1', received_date: '2026-11-25', procurement_record_id: order45 });
    expect(a.status).toBe(201);
    expect(a.body.data.due_date).toBe('2027-01-09');
    const b = await create(inv, { ...OK, invoice_no: 'INV-T2', procurement_record_id: order45 });
    expect(b.body.data.due_date).toBe('2027-01-04');
  });

  it('never replaces a typed due date, and does nothing without terms or an order', async () => {
    const typed = await create(inv, { ...OK, invoice_no: 'INV-T3', due_date: '2026-12-01', procurement_record_id: order45 });
    expect(typed.body.data.due_date).toBe('2026-12-01');
    const none = await create(inv, { ...OK, invoice_no: 'INV-T4', procurement_record_id: orderNone });
    expect(none.body.data.due_date).toBeUndefined();
    const free = await create(inv, { ...OK, invoice_no: 'INV-T5' });
    expect(free.body.data.due_date).toBeUndefined();
  });

  it('a due date cleared later stays cleared', async () => {
    const rec = await createRec(inv, { ...OK, invoice_no: 'INV-T6', procurement_record_id: order45 });
    expect(rec.data.due_date).toBe('2027-01-04');
    const cleared = await patch(inv.entry.api, 'invoices', rec.id, rec.version, { data: { due_date: null } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.due_date).toBeUndefined();
  });

  it('carries the payment terms column in the Procurement import template (tpl_columns default, 0095 in_template)', async () => {
    const { rows } = await db.query<{ cols: { code: string; header: string }[] }>(`SELECT public.tpl_columns('procurement') AS cols`);
    const col = rows[0].cols.find((c) => c.code === 'payment_terms_days');
    expect(col).toBeDefined();
    expect(col!.header).toBe('Payment terms (days)');
  });
});
