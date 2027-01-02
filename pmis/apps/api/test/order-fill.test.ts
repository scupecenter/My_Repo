import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, Team, approveAll, createRec, patch, post, recPath, regCell, team } from './reg-helpers';
import { partyWithContract } from './p4b-helpers';
import { actor } from './wf-helpers';

/**
 * Migration 5071 (F7 + F4/F10, deep review area 4): the warehouse/issues write-time pattern (validate the order + copy
 * PR No. / contractor as derived, never typed) reaches invoices (contractor; PR/PO were already read in 0430), meetings,
 * contract_boq and change_control; and the stored copies are refreshed when the source order is approved (F4/F10).
 *
 * Meetings and contract_boq are NOT site-scoped (site_scoped=false: 024, 1130), so their creates send no site_id — reg_apply
 * refuses one with 422 not_site_scoped — and the fill never depends on the record's site. Invoices and change_control are
 * site-scoped, so theirs keep site_id.
 */
let app: NestExpressApplication;
let db: PgClient;
let proc: Team;
let order: string;
let party: string;
let otherParty: string;
const madeCells: string[] = [];
const addedHolders: string[] = [];

const REGION = 6;
const OK_INV = { invoice_no: 'INV-F7', invoice_date: '2026-11-20', amount: 900 };
const OK_MTG = { meeting_date: '2026-01-06', title: 'M-F7' };
const OK_BOQ = { boq_no: 'BOQ-F7', item_desc: 'Item F7', package: 'Civil', unit: 'pcs', contract_qty: 1 };
const OK_CC = { change_id: 'CH-F7', change_type: 'Scope Change' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  proc = await team(app, db, 'procurement', 'procurement', REGION);
  party = await partyWithContract(db, { name: 'F7 Co', type: 'cw_contractor', scopes: ['CW'] });
  otherParty = await partyWithContract(db, { name: 'F7 Other', type: 'cw_contractor', scopes: ['CW'] });
  const o = await createRec({ ...proc, site: proc.site }, { ...PROC, pr_no: 'PR-F7', po_wo_no: 'PO-F7', po_wo_date: '2026-01-06' }, { external_party_id: party });
  order = (await approveAll({ ...proc, site: proc.site }, o.id, o.version)).entity_id as string;
});
afterAll(async () => {
  if (addedHolders.length) await db.query(`DELETE FROM matrix_cell_assignees WHERE kind = 'user' AND ref_id = ANY($1::uuid[]) AND cell_id IN (SELECT id FROM matrix_cells WHERE region_id IS NULL AND level = 1)`, [addedHolders]);
  if (madeCells.length) await db.query(`DELETE FROM matrix_cells WHERE id = ANY($1::uuid[])`, [madeCells]);
  await db.end();
});

/** One user who enters a register and also reads Procurement in the region (the matrix decides who may pick an order). */
async function entryWithProcView(key: string): Promise<Team> {
  const t = await team(app, db, key, key, REGION);
  const both = await actor(app, db, { level: 'entry', grants: [...G(key, 'view', 'create', 'edit'), ...G('procurement', 'view')], regions: [REGION], modules: null });
  await regCell(db, key, REGION, 'entry', { user: [both.user.id] });
  // Meetings and contract_boq are not site-scoped: reg_save_record looks for the entry holders of their GLOBAL row (region NULL), not of region 6.
  // Add this user to that row (created when the register has none); afterAll puts the Matrix back as it was.
  if (key === 'meetings' || key === 'contract_boq') {
    let cell = (await db.query(`SELECT id FROM matrix_cells WHERE register_key = $1 AND level = 1 AND region_id IS NULL`, [key])).rows[0]?.id as string | undefined;
    if (!cell) {
      cell = (await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, 1, 'any_one'::"MatrixRule", NULL, true, now()) RETURNING id`, [key])).rows[0].id as string;
      madeCells.push(cell);
    }
    await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [cell, both.user.id]);
    addedHolders.push(both.user.id);
  }
  return { ...t, site: proc.site, entry: both };
}

const stored = async (key: string, id: string) =>
  (await db.query(`SELECT data FROM register_records WHERE id = $1`, [id])).rows[0].data as Record<string, unknown>;

describe('invoice contractor from the order', () => {
  it('fills the supplier from the order, and refuses a typed different supplier', async () => {
    const inv = await entryWithProcView('invoices');
    const create = (data: Record<string, unknown>) => inv.entry.api.call('post', recPath('invoices'), { site_id: inv.site.id, data });
    const bad = await create({ ...OK_INV, invoice_no: 'INV-F7B', procurement_record_id: order, supplier_party_id: otherParty });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain('contractor_from_order');
    const res = await create({ ...OK_INV, invoice_no: 'INV-F7A', procurement_record_id: order });
    expect(res.status).toBe(201);
    expect(res.body.data.supplier_party_id).toBe(party);
    expect(res.body.data.supplier).toBe('F7 Co');
    expect(res.body.data.order_pr_no).toBe('PR-F7');
    expect(res.body.data.order_po_wo_no).toBe('PO-F7');
  });
});

describe('meetings, contract_boq and change_control read PR / PO from the order', () => {
  it('meetings: fills the numbers, and they cannot be typed', async () => {
    const mtg = await entryWithProcView('meetings');
    const create = (data: Record<string, unknown>) => mtg.entry.api.call('post', recPath('meetings'), { data });
    const typed = await create({ ...OK_MTG, title: 'M-F7T', procurement_record_id: order, order_pr_no: 'TYPED' });
    expect(typed.status).toBe(422);
    expect(JSON.stringify(typed.body)).toContain('field_read_only');
    const res = await create({ ...OK_MTG, procurement_record_id: order });
    expect(res.status).toBe(201);
    expect(res.body.data.order_pr_no).toBe('PR-F7');
    expect(res.body.data.order_po_wo_no).toBe('PO-F7');
    const cleared = await patch(mtg.entry.api, 'meetings', res.body.id, res.body.version, { data: { procurement_record_id: null } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.order_pr_no).toBeUndefined();
  });

  it('contract_boq: fills the numbers', async () => {
    const boq = await entryWithProcView('contract_boq');
    const res = await boq.entry.api.call('post', recPath('contract_boq'), { data: { ...OK_BOQ, procurement_record_id: order } });
    expect(res.status).toBe(201);
    expect(res.body.data.order_pr_no).toBe('PR-F7');
    expect(res.body.data.order_po_wo_no).toBe('PO-F7');
  });

  it('change_control: fills the numbers on top of the existing validation', async () => {
    const cc = await entryWithProcView('change_control');
    const res = await cc.entry.api.call('post', recPath('change_control'), { site_id: cc.site.id, data: { ...OK_CC, procurement_order_id: order } });
    expect(res.status).toBe(201);
    expect(res.body.data.order_pr_no).toBe('PR-F7');
    expect(res.body.data.order_po_wo_no).toBe('PO-F7');
    const bad = await cc.entry.api.call('post', recPath('change_control'), { site_id: cc.site.id, data: { ...OK_CC, change_id: 'CH-F7B', procurement_order_id: '00000000-0000-4000-8000-000000000000' } });
    expect(bad.status).toBe(422);
  });
});

describe('an order on a site still fills a site-less record (the order links are same_site=false)', () => {
  it('meetings: fills the numbers from an order on another site', async () => {
    const mtg = await entryWithProcView('meetings');
    const res = await mtg.entry.api.call('post', recPath('meetings'), { data: { ...OK_MTG, title: 'M-F7X', procurement_record_id: order } });
    expect(res.status).toBe(201);
    expect(res.body.data.order_pr_no).toBe('PR-F7');
    expect(res.body.data.order_po_wo_no).toBe('PO-F7');
  });

  it('contract_boq: fills the numbers from an order on another site', async () => {
    const boq = await entryWithProcView('contract_boq');
    const res = await boq.entry.api.call('post', recPath('contract_boq'), { data: { ...OK_BOQ, boq_no: 'BOQ-F7X', procurement_record_id: order } });
    expect(res.status).toBe(201);
    expect(res.body.data.order_pr_no).toBe('PR-F7');
    expect(res.body.data.order_po_wo_no).toBe('PO-F7');
  });
});

describe('re-fire on source approval (F4/F10)', () => {
  it('refreshes an entry record when a new version of its order is approved, without touching the record', async () => {
    const mtg = await entryWithProcView('meetings');
    const created = await mtg.entry.api.call('post', recPath('meetings'), { data: { ...OK_MTG, title: 'M-F7R', procurement_record_id: order } });
    expect(created.status).toBe(201);
    const rec = created.body as Record<string, any>;
    expect(rec.data.order_pr_no).toBe('PR-F7');
    // a new approved version of the same order, with another PR number
    const v1 = (await db.query(`SELECT id, version_no FROM register_records WHERE entity_id = $1 AND is_current`, [order])).rows[0] as { id: string; version_no: number };
    const v2 = await post(proc.entry.api, 'procurement', v1.id, 'versions', (await db.query(`SELECT version FROM register_records WHERE id = $1`, [v1.id])).rows[0].version);
    expect(v2.status).toBe(201);
    const patched = await patch(proc.entry.api, 'procurement', v2.body.id, v2.body.version, { data: { pr_no: 'PR-F7B' } });
    expect(patched.status).toBe(200);
    await approveAll({ ...proc, site: proc.site }, v2.body.id, patched.body.version);
    expect((await stored('meetings', rec.id)).order_pr_no).toBe('PR-F7B');
    expect((await stored('meetings', rec.id)).order_po_wo_no).toBe('PO-F7');
    // F4 completion: re-running the refill by hand is idempotent and keeps the fresh copies
    const refill = await db.query(`SELECT proc_order_refill_targets($1::uuid) AS n`, [order]);
    expect(refill.rows[0].n).toBeGreaterThanOrEqual(1);
    expect((await stored('meetings', rec.id)).order_pr_no).toBe('PR-F7B');
  });
});
