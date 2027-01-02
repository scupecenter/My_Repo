import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, patch, post, recPath } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * SEC-VIDEO14-P4 (Ahmed decision 957), sham_app surface: the payable amount is
 * recalculated server-side from the canonical contract, purchase order and
 * receipt/acceptance records (the lowest legal cap wins), payment blocking is
 * ON by default, enforcement is a database trigger covering API, import,
 * portal and direct writers, and only a dual-approved exception with a
 * recorded reason (never the requester, never the invoice creator) lets one
 * payment through, exactly once.
 */
let app: NestExpressApplication;
let db: PgClient;
let requester: Actor;
let approver1: Actor;
let approver2: Actor;
let creator: Actor;
let plain: Actor;
let siteId: string;
let otherSiteId: string;
let itemId: string;
let seq = 0;
const uniq = (): string => `${Date.now()}-${++seq}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  requester = await plainAdmin(app, db);
  approver1 = await plainAdmin(app, db);
  approver2 = await plainAdmin(app, db);
  creator = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  siteId = (await makeSite(db, 5)).id;
  otherSiteId = (await makeSite(db, 5)).id;
  const item = await db.query('SELECT id FROM warehouse_items ORDER BY created_at LIMIT 1');
  itemId = item.rows[0].id as string;
  const cur = await requester.api.call('get', '/finance-hub/payment-guard/settings');
  const restore = await requester.api.call('post', '/finance-hub/payment-guard/settings/restore-defaults',
    { reason: 'SEC-VIDEO14-P4 test: secure defaults' }, { 'If-Match': `"${cur.body.version}"` });
  expect(restore.status).toBe(200);
}, 600_000);
afterAll(async () => {
  await db.end();
  await app.close();
});

const invoice = (no: string, amount: number, state = 'Received', extra: Record<string, unknown> = {}) => ({
  invoice_no: no, invoice_date: '2026-11-20', amount, invoice_state: state, currency: 'LYD', ...extra,
});

async function mkRec(key: string, data: Record<string, unknown>, over: {
  site?: string | null; state?: string; recordType?: string | null; createdBy?: string;
} = {}): Promise<{ entityId: string; id: string }> {
  const site = over.site === undefined ? siteId : over.site;
  const region = site ? (await db.query('SELECT region_id FROM sites WHERE id = $1', [site])).rows[0].region_id : null;
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, true, $6, 2, 2, 1, $7::jsonb, $8, now())
     RETURNING entity_id, id`,
    [key, over.recordType ?? null, site, region, site === null, over.state ?? 'approved',
     JSON.stringify(data), over.createdBy ?? requester.user.id]);
  return { entityId: r.rows[0].entity_id as string, id: r.rows[0].id as string };
}

async function mkPo(over: { site?: string; state?: string; currency?: string; orderStatus?: string } = {}): Promise<string> {
  const po = await mkRec('procurement', {
    scope: 'CW', delivery: 'Outsourced', pr_no: `PG-PO-${uniq()}`, pr_date: '2026-01-05',
    order_status: over.orderStatus ?? 'Open', currency: over.currency ?? 'LYD',
  }, { site: over.site ?? siteId, state: over.state ?? 'approved' });
  return po.entityId;
}

async function mkBoq(poEntity: string, qty: number, price: number, state = 'approved', currency = 'LYD'): Promise<void> {
  await mkRec('contract_boq', {
    contract_ref: `PG-BOQ-${uniq()}`, description: 'Payment guard BOQ line',
    contract_qty: qty, unit_price: price, procurement_record_id: poEntity,
    warehouse_item_id: itemId, currency,
  }, { site: null, state });
}

async function mkReceipt(poEntity: string, qty: number): Promise<string> {
  const wh = await mkRec('warehouse', { procurement_order_id: poEntity }, { recordType: 'pl' });
  const region = (await db.query('SELECT region_id FROM sites WHERE id = $1', [siteId])).rows[0].region_id;
  const mv = await db.query(
    `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, created_by, posted_at)
     VALUES ($1, $2, 'pl', 'receipt', 'posted', $3, $4, $5, now()) RETURNING id`,
    [wh.entityId, wh.id, siteId, region, requester.user.id]);
  await db.query(
    'INSERT INTO wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, sort_order) VALUES ($1, $2, $3, $3, $4, 0)',
    [mv.rows[0].id, itemId, qty, 'Good']);
  return mv.rows[0].id as string;
}

async function mkContract(value: number, over: { advance?: number; currency?: string; state?: string; site?: string } = {}): Promise<string> {
  const r = await db.query(
    `INSERT INTO pmo_contracts (contract_ref, title_en, site_id, state, contract_value, advance_amount, currency, created_by, updated_by)
     VALUES ($1, 'Payment guard contract', $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
    [`PG-CT-${uniq()}`, over.site ?? siteId, over.state ?? 'active', value, over.advance ?? 0,
     over.currency ?? 'LYD', requester.user.id]);
  return r.rows[0].id as string;
}

async function createInvoice(amount: number, extra: Record<string, unknown> = {}, who: Actor = requester, state = 'Received') {
  return who.api.call('post', recPath('invoices'),
    { site_id: siteId, data: invoice(`PG-${uniq()}`, amount, state, extra) });
}

let milestoneCodeCache: string | null = null;
/** A milestone/stage code that exists in a published workflow version right
 * now: the ambient seed code depends on which other suites ran before this
 * file in the shared test database, so the fixture reads it live. */
async function milestoneCode(): Promise<string> {
  if (milestoneCodeCache) return milestoneCodeCache;
  const r = await db.query(
    `SELECT s.code FROM stage_definitions s
       JOIN workflow_definitions w ON w.id = s.workflow_id AND w.status = 'published'
      WHERE s.is_active ORDER BY w.version DESC, s.seq LIMIT 1`);
  milestoneCodeCache = r.rows[0].code as string;
  return milestoneCodeCache;
}

async function requestException(entityId: string, amount: number, currency = 'LYD', who: Actor = requester) {
  return who.api.call('post', '/finance-hub/payment-guard/exceptions', {
    invoice_entity_id: entityId, amount, currency,
    reason: 'Documented exceptional payment for the payment guard test.',
  });
}

async function approveException(id: string, who: Actor) {
  return who.api.call('post', `/finance-hub/payment-guard/exceptions/${id}/approval`,
    { reason: 'Independent approval after checking the documents.' });
}

async function dualApprovedException(entityId: string, amount: number, currency = 'LYD'): Promise<string> {
  const exc = await requestException(entityId, amount, currency);
  expect(exc.status).toBe(201);
  expect((await approveException(exc.body.id, approver1)).status).toBe(200);
  const two = await approveException(exc.body.id, approver2);
  expect(two.status).toBe(200);
  expect(two.body.status).toBe('approved');
  return exc.body.id as string;
}

describe('payment guard settings (SEC-VIDEO14-P4)', () => {
  it('defaults secure, If-Match required, registry schema declared, RBAC enforced', async () => {
    const got = await requester.api.call('get', '/finance-hub/payment-guard/settings');
    expect(got.status).toBe(200);
    expect(got.body.settings).toMatchObject({
      block_payment: true, require_order_or_contract: true, require_receipt: true,
      payment_milestones: true, exception_required_approvals: 2,
      deduct_advance: true, retention_pct: 0,
    });
    expect(got.body.defaults.block_payment).toBe(true);
    expect(typeof got.body.version).toBe('number');
    const noMatch = await requester.api.call('put', '/finance-hub/payment-guard/settings', {
      reason: 'missing If-Match', settings: got.body.settings,
    });
    expect(noMatch.status).toBe(428);
    const stale = await requester.api.call('put', '/finance-hub/payment-guard/settings', {
      reason: 'stale If-Match', settings: got.body.settings,
    }, { 'If-Match': '"999999"' });
    expect(stale.status).toBe(412);
    const bad = await requester.api.call('put', '/finance-hub/payment-guard/settings', {
      reason: 'single approval attempt',
      settings: { ...got.body.settings, exception_required_approvals: 1 },
    }, { 'If-Match': `"${got.body.version}"` });
    expect(bad.status).toBe(422);
    const badModule = await requester.api.call('put', '/finance-hub/payment-guard/settings', {
      reason: 'approver module outside the valid list',
      settings: { ...got.body.settings, exception_approver_module: 'invoices' },
    }, { 'If-Match': `"${got.body.version}"` });
    expect(badModule.status).toBe(422);
    const denied = await plain.api.call('put', '/finance-hub/payment-guard/settings', {
      reason: 'no admin.settings edit', settings: got.body.settings,
    }, { 'If-Match': `"${got.body.version}"` });
    expect(denied.status).toBe(403);
    const reg = await db.query(
      `SELECT key, owner_door, screen, schema, validation FROM settings_registry WHERE key = 'finance.payment_guard'`);
    expect(reg.rows[0]).toMatchObject({ owner_door: 'admin_save_setting', screen: '/admin/settings/finance-hub' });
    expect(Object.keys(reg.rows[0].schema.properties)).toContain('exception_approver_module');
    expect(reg.rows[0].validation.required_keys).toContain('block_payment');
    expect(reg.rows[0].schema.required).toContain('block_payment');
  });

  it('the generic settings-engine save cannot bypass the dedicated validation', async () => {
    const got = await requester.api.call('get', '/finance-hub/payment-guard/settings');
    const save = (value: unknown) => requester.api.call('put', '/settings/engine/value', {
      key: 'finance.payment_guard', scope: 'global', value,
      reason: 'generic engine bypass attempt',
    }, { 'If-Match': `"${got.body.version}"` });
    expect((await save({ ...got.body.settings, exception_approver_module: 'invoices' })).status).toBe(422);
    expect((await save({ ...got.body.settings, block_payment: 'yes' })).status).toBe(422);
    expect((await save({ ...got.body.settings, exception_required_approvals: 1 })).status).toBe(422);
    const missing = { ...got.body.settings } as Record<string, unknown>;
    delete missing.block_payment;
    expect((await save(missing)).status).toBe(422);
    const after = await requester.api.call('get', '/finance-hub/payment-guard/settings');
    expect(after.body.settings).toEqual(got.body.settings);
  });

  it('restore preview shows the diff and restore returns the secure defaults', async () => {
    const got = await requester.api.call('get', '/finance-hub/payment-guard/settings');
    const put = await requester.api.call('put', '/finance-hub/payment-guard/settings', {
      reason: 'raise tolerance for the preview test',
      settings: { ...got.body.settings, tolerance_pct: 9 },
    }, { 'If-Match': `"${got.body.version}"` });
    expect(put.status).toBe(200);
    const preview = await requester.api.call('get', '/finance-hub/payment-guard/settings/restore-preview');
    expect(preview.status).toBe(200);
    expect(preview.body.changed).toBe(true);
    expect(preview.body.current.tolerance_pct).toBe(9);
    expect(preview.body.default.tolerance_pct).toBe(0);
    const cur = await requester.api.call('get', '/finance-hub/payment-guard/settings');
    const restore = await requester.api.call('post', '/finance-hub/payment-guard/settings/restore-defaults',
      { reason: 'back to secure defaults' }, { 'If-Match': `"${cur.body.version}"` });
    expect(restore.status).toBe(200);
    expect(restore.body.settings.tolerance_pct).toBe(0);
    expect(restore.body.settings.block_payment).toBe(true);
  });
});

describe('payment guard canonical payable (SEC-VIDEO14-P4)', () => {
  it('an invoice with no order or contract cannot be saved as Paid by default', async () => {
    const res = await createInvoice(100, {}, requester, 'Paid');
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('payment_blocked');
  });

  it('receipt-backed PO payment passes at the server payable and is stamped', async () => {
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 10);
    const created = await createInvoice(1000, { procurement_record_id: po });
    expect(created.status).toBe(201);
    const paid = await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } });
    expect(paid.status).toBe(200);
    const row = await db.query(
      `SELECT data->>'server_payable_amount' AS payable, data->>'payment_guard_status' AS status
       FROM register_records WHERE entity_id = $1 ORDER BY version_no DESC LIMIT 1`, [created.body.entity_id]);
    expect(Number(row.rows[0].payable)).toBe(1000);
    expect(row.rows[0].status).toBe('ok');
    const over = await createInvoice(1, { procurement_record_id: po });
    const overPaid = await patch(requester.api, 'invoices', over.body.id, over.body.version,
      { data: { invoice_state: 'Paid' } });
    expect(overPaid.status).toBe(422);
  });

  it('the contract cap is not overwritten by a larger BOQ value', async () => {
    const contract = await mkContract(600);
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 10);
    const created = await createInvoice(700, { procurement_record_id: po, contract_id: contract });
    expect(created.status).toBe(201);
    const blocked = await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } });
    expect(blocked.status).toBe(422);
    const exact = await createInvoice(600, { procurement_record_id: po, contract_id: contract });
    const paid = await patch(requester.api, 'invoices', exact.body.id, exact.body.version,
      { data: { invoice_state: 'Paid' } });
    expect(paid.status).toBe(200);
  });

  it('advance deduction and retention settings reduce the contract leg', async () => {
    const contract = await mkContract(1000, { advance: 200 });
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 10);
    const over = await createInvoice(900, { procurement_record_id: po, contract_id: contract });
    expect((await patch(requester.api, 'invoices', over.body.id, over.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
    const exact = await createInvoice(800, { procurement_record_id: po, contract_id: contract });
    expect((await patch(requester.api, 'invoices', exact.body.id, exact.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(200);
  });

  it('an unapproved PO, a different-site PO and an unapproved BOQ line give no payable', async () => {
    const unapproved = await mkPo({ state: 'in_review' });
    await mkBoq(unapproved, 10, 100);
    await mkReceipt(unapproved, 10);
    // The invoice link rule (0407) already refuses, in entry, an order that
    // is not an approved Procurement record of the same site, so these two
    // invoices cannot even be entered against such an order; the payment
    // guard canonical recalculation independently gives them no payable.
    const a = await createInvoice(100, { procurement_record_id: unapproved });
    expect(a.status).toBe(422);
    expect(JSON.stringify(a.body)).toContain('order_not_found');

    const otherSitePo = await mkPo({ site: otherSiteId });
    await mkBoq(otherSitePo, 10, 100);
    await mkReceipt(otherSitePo, 10);
    const b = await createInvoice(100, { procurement_record_id: otherSitePo });
    expect(b.status).toBe(422);
    expect(JSON.stringify(b.body)).toContain('order_other_site');

    const po = await mkPo();
    await mkBoq(po, 10, 100, 'in_review');
    await mkReceipt(po, 10);
    const c = await createInvoice(100, { procurement_record_id: po });
    expect(c.status).toBe(201);
    expect((await patch(requester.api, 'invoices', c.body.id, c.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
  });

  it('currency is checked on the PO-only path too', async () => {
    const po = await mkPo({ currency: 'USD' });
    await mkBoq(po, 10, 100, 'approved', 'USD');
    await mkReceipt(po, 10);
    const wrong = await createInvoice(100, { procurement_record_id: po, currency: 'EUR' });
    expect(wrong.status).toBe(201);
    expect((await patch(requester.api, 'invoices', wrong.body.id, wrong.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
    const right = await createInvoice(100, { procurement_record_id: po, currency: 'USD' });
    expect((await patch(requester.api, 'invoices', right.body.id, right.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(200);
  });

  it('a linked Pass acceptance pays its recorded amount only; an unlinked Pass opens nothing', async () => {
    const contract = await mkContract(5000);
    const linked = await mkRec('acceptance_tests', {
      contractor_record_id: requester.user.id, result: 'Pass',
      contract_id: contract, accepted_amount: 400, currency: 'LYD',
    });
    const ok = await createInvoice(400, { contract_id: contract, acceptance_record_id: linked.entityId });
    expect(ok.status).toBe(201);
    expect((await patch(requester.api, 'invoices', ok.body.id, ok.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(200);
    const over = await createInvoice(401, { contract_id: contract, acceptance_record_id: linked.entityId });
    expect((await patch(requester.api, 'invoices', over.body.id, over.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);

    const unlinked = await mkRec('acceptance_tests', {
      contractor_record_id: requester.user.id, result: 'Pass', accepted_amount: 400, currency: 'LYD',
    });
    const blocked = await createInvoice(400, { contract_id: contract, acceptance_record_id: unlinked.entityId });
    expect((await patch(requester.api, 'invoices', blocked.body.id, blocked.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
  });

  it('the database trigger blocks direct import/portal-style writers', async () => {
    const created = await createInvoice(100);
    expect(created.status).toBe(201);
    await expect(db.query(
      `UPDATE register_records SET data = data || '{"invoice_state":"Paid"}'::jsonb WHERE entity_id = $1`,
      [created.body.entity_id])).rejects.toThrow(/payment_blocked|payment_guard/);
    await expect(mkRec('invoices', invoice(`PG-DIRECT-${uniq()}`, 100, 'Paid')))
      .rejects.toThrow(/payment_blocked|payment_guard/);
  });

  it('an approval transition rechecks the payable', async () => {
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    const movement = await mkReceipt(po, 10);
    const created = await createInvoice(500, { procurement_record_id: po }, requester, 'Paid');
    expect(created.status).toBe(201);
    await db.query(`UPDATE wh_movements SET status = 'cancelled' WHERE id = $1`, [movement]);
    const submitted = await post(requester.api, 'invoices', created.body.id, 'submit', created.body.version);
    expect(submitted.status).toBe(422);
  });
});

describe('payment guard exceptions (SEC-VIDEO14-P4)', () => {
  it('dual approval: self and single approval fail, two distinct approvers pass once, audit complete', async () => {
    const created = await createInvoice(100);
    expect(created.status).toBe(201);
    const exc = await requestException(created.body.entity_id, 100);
    expect(exc.status).toBe(201);
    const id = exc.body.id as string;
    expect((await approveException(id, requester)).status).not.toBe(200);
    expect([403, 422]).toContain((await approveException(id, plain)).status);
    const one = await approveException(id, approver1);
    expect(one.status).toBe(200);
    expect(one.body.status).toBe('pending');
    expect((await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
    expect((await approveException(id, approver1)).status).not.toBe(200);
    const two = await approveException(id, approver2);
    expect(two.status).toBe(200);
    expect(two.body.status).toBe('approved');
    const paid = await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } });
    expect(paid.status).toBe(200);
    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'payment_guard_exception' AND entity_id = $1 ORDER BY id`, [id]);
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      'payment_guard_exception_requested',
      'payment_guard_exception_approved',
      'payment_guard_exception_approved',
      'payment_guard_exception_used',
    ]);
    const list = await approver1.api.call('get', '/finance-hub/payment-guard/exceptions');
    expect(list.status).toBe(200);
    const mine = (list.body.items as { id: string; status: string; claimed_amount: number }[])
      .find((e) => e.id === id);
    expect(mine?.status).toBe('used');
    expect(Number(mine?.claimed_amount)).toBe(100);
  });

  it('the invoice creator cannot approve even when another person requested', async () => {
    const created = await createInvoice(100, {}, creator);
    expect(created.status).toBe(201);
    const exc = await requestException(created.body.entity_id, 100);
    expect(exc.status).toBe(201);
    expect((await approveException(exc.body.id, creator)).status).not.toBe(200);
    expect((await approveException(exc.body.id, approver1)).status).toBe(200);
    expect((await approveException(exc.body.id, approver2)).status).toBe(200);
  });

  it('cap, expiry, reuse on another invoice and amount increase are all blocked', async () => {
    const created = await createInvoice(100);
    expect((await requestException(created.body.entity_id, 101)).status).toBe(422);

    const expiring = await createInvoice(100);
    const excId = await dualApprovedException(expiring.body.entity_id, 100);
    await db.query(`UPDATE payment_guard_exceptions SET expires_at = now() - interval '1 hour' WHERE id = $1`, [excId]);
    expect((await patch(requester.api, 'invoices', expiring.body.id, expiring.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);

    const first = await createInvoice(100);
    await dualApprovedException(first.body.entity_id, 100);
    expect((await patch(requester.api, 'invoices', first.body.id, first.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(200);
    const raised = await db.query(
      `SELECT id, version FROM register_records WHERE entity_id = $1 ORDER BY version_no DESC LIMIT 1`, [first.body.entity_id]);
    expect((await patch(requester.api, 'invoices', raised.rows[0].id, raised.rows[0].version,
      { data: { amount: 101 } })).status).toBe(422);
    const second = await createInvoice(100);
    expect((await patch(requester.api, 'invoices', second.body.id, second.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
  });

  it('a revoked exception no longer pays', async () => {
    const created = await createInvoice(100);
    const excId = await dualApprovedException(created.body.entity_id, 100);
    const revoked = await approver1.api.call('post', `/finance-hub/payment-guard/exceptions/${excId}/revocation`,
      { reason: 'Revoked after review of the supporting documents.' });
    expect(revoked.status).toBe(200);
    expect(revoked.body.status).toBe('revoked');
    expect((await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
  });

  it('milestone plus main verdict consume the exception exactly once', async () => {
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 10);
    const created = await createInvoice(800, {
      procurement_record_id: po, milestone_code: await milestoneCode(), payment_milestone_pct: 50,
    });
    expect(created.status).toBe(201);
    expect((await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
    const excId = await dualApprovedException(created.body.entity_id, 800);
    const paid = await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } });
    expect(paid.status).toBe(200);
    const row = await db.query(
      `SELECT status, used_amount FROM payment_guard_exceptions WHERE id = $1`, [excId]);
    expect(row.rows[0].status).toBe('used');
    expect(Number(row.rows[0].used_amount)).toBe(800);
    const approvals = await db.query(
      'SELECT count(*)::int AS n FROM payment_guard_exception_approvals WHERE exception_id = $1', [excId]);
    expect(approvals.rows[0].n).toBe(2);
  });
});

describe('payment guard WBS (SEC-VIDEO14-P4)', () => {
  it('a WBS payment milestone is guarded by the same canonical payable', async () => {
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 10);
    const ipc = await mkRec('invoices', invoice(`PG-IPC-${uniq()}`, 500, 'Approved', {
      procurement_record_id: po, milestone_code: await milestoneCode(), payment_milestone_pct: 50,
    }));
    const node = await db.query(
      `INSERT INTO pmo_wbs_nodes (site_id, code, name, duration_days, status, created_by, updated_by,
         payment_milestone, milestone_code, payment_amount, payment_currency, payment_status,
         po_record_id, ipc_record_id, payment_approved_by, payment_approved_at)
       VALUES ($1, $2, 'Payment guard milestone', 10, 'active', $3, $3,
         true, $6, 600, 'LYD', 'draft', $4, $5, $3, now()) RETURNING id`,
      [siteId, `PG${uniq().replace(/[^A-Za-z0-9]/g, '').slice(0, 20)}`, requester.user.id, po, ipc.entityId, await milestoneCode()]);
    const nodeId = node.rows[0].id as string;
    await expect(db.query(
      `UPDATE pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now() WHERE id = $1`, [nodeId]))
      .rejects.toThrow(/payment_blocked|payment_guard/);
    await db.query('UPDATE pmo_wbs_nodes SET payment_amount = 500 WHERE id = $1', [nodeId]);
    const paid = await db.query(
      `UPDATE pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now()
        WHERE id = $1 RETURNING payment_status, payment_amount, po_record_id, ipc_record_id`,
      [nodeId]);
    expect(paid.rows[0].payment_status).toBe('paid');
    expect(Number(paid.rows[0].payment_amount)).toBe(500);
    expect(paid.rows[0].po_record_id).toBe(po);
    expect(paid.rows[0].ipc_record_id).toBe(ipc.entityId);
  });

  it('a second WBS payment for the same IPC never reuses a used exception', async () => {
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 10);
    const ipc = await mkRec('invoices', invoice(`PG-IPC2-${uniq()}`, 1000, 'Approved', {
      procurement_record_id: po, milestone_code: await milestoneCode(), payment_milestone_pct: 50,
    }));
    const mkNode = async (): Promise<string> => {
      const node = await db.query(
        `INSERT INTO pmo_wbs_nodes (site_id, code, name, duration_days, status, created_by, updated_by,
           payment_milestone, milestone_code, payment_amount, payment_currency, payment_status,
           po_record_id, ipc_record_id, payment_approved_by, payment_approved_at)
         VALUES ($1, $2, 'Payment guard milestone', 10, 'active', $3, $3,
           true, $6, 600, 'LYD', 'draft', $4, $5, $3, now()) RETURNING id`,
        [siteId, `PG${uniq().replace(/[^A-Za-z0-9]/g, '').slice(0, 20)}`,
         requester.user.id, po, ipc.entityId, await milestoneCode()]);
      return node.rows[0].id as string;
    };
    const first = await mkNode();
    await expect(db.query(
      `UPDATE pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now() WHERE id = $1`,
      [first])).rejects.toThrow(/payment_blocked|payment_guard/);
    const excId = await dualApprovedException(ipc.entityId, 600);
    await db.query(
      `UPDATE pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now() WHERE id = $1`,
      [first]);
    const used = await db.query(
      'SELECT status, used_amount FROM payment_guard_exceptions WHERE id = $1', [excId]);
    expect(used.rows[0].status).toBe('used');
    expect(Number(used.rows[0].used_amount)).toBe(600);
    const second = await mkNode();
    await expect(db.query(
      `UPDATE pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now() WHERE id = $1`,
      [second])).rejects.toThrow(/payment_blocked|payment_guard/);
    await db.query('UPDATE pmo_wbs_nodes SET payment_amount = 500 WHERE id = $1', [second]);
    await expect(db.query(
      `UPDATE pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now() WHERE id = $1`,
      [second])).rejects.toThrow(/payment_blocked|payment_guard/);
  });
});

describe('payment guard strict single use and stamp freshness (SEC-VIDEO14-P4)', () => {
  const current = async (entityId: string) => {
    const r = await db.query(
      'SELECT id, version, data FROM register_records WHERE entity_id = $1 ORDER BY version_no DESC LIMIT 1',
      [entityId]);
    return r.rows[0] as { id: string; version: number; data: Record<string, unknown> };
  };

  it('un-Paying then re-Paying never reuses the used exception, even for less', async () => {
    const created = await createInvoice(100);
    expect(created.status).toBe(201);
    await dualApprovedException(created.body.entity_id, 100);
    expect((await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(200);
    let cur = await current(created.body.entity_id);
    expect(cur.data.payment_guard_status).toBe('exception');
    expect(cur.data.payment_guard_stamp_exception_status).toBe('used');
    expect(cur.data.payment_guard_previously_paid).toBe(true);
    expect((await patch(requester.api, 'invoices', cur.id, cur.version,
      { data: { invoice_state: 'Approved' } })).status).toBe(200);
    cur = await current(created.body.entity_id);
    expect(cur.data.server_payable_amount).toBeUndefined();
    expect(cur.data.payment_guard_status).toBeUndefined();
    expect(cur.data.payment_guard_previously_paid).toBe(true);
    expect((await patch(requester.api, 'invoices', cur.id, cur.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
    cur = await current(created.body.entity_id);
    expect((await patch(requester.api, 'invoices', cur.id, cur.version,
      { data: { amount: 90, invoice_state: 'Paid' } })).status).toBe(422);
  });

  it('acceptance is never added on top of the warehouse received value', async () => {
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 5);
    const acc = await mkRec('acceptance_tests', {
      result: 'Pass', procurement_record_id: po, accepted_amount: 500, currency: 'LYD',
    });
    const over = await createInvoice(600, {
      procurement_record_id: po, acceptance_record_id: acc.entityId,
    });
    expect(over.status).toBe(201);
    expect((await patch(requester.api, 'invoices', over.body.id, over.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(422);
    const exact = await createInvoice(500, {
      procurement_record_id: po, acceptance_record_id: acc.entityId,
    });
    expect((await patch(requester.api, 'invoices', exact.body.id, exact.body.version,
      { data: { invoice_state: 'Paid' } })).status).toBe(200);
  });

  it('the Approved stamp is bound, recomputed on change, and cleared after Paid', async () => {
    const po = await mkPo();
    await mkBoq(po, 10, 100);
    await mkReceipt(po, 10);
    const created = await createInvoice(500, { procurement_record_id: po }, requester, 'Approved');
    expect(created.status).toBe(201);
    let cur = await current(created.body.entity_id);
    expect(cur.data.payment_guard_status).toBe('ok');
    expect(cur.data.payment_guard_stamp_state).toBe('Approved');
    expect(Number(cur.data.payment_guard_stamp_amount)).toBe(500);
    expect(cur.data.payment_guard_stamp_order_id).toBe(po);
    expect(cur.data.payment_guard_previously_paid).toBeUndefined();
    expect((await patch(requester.api, 'invoices', cur.id, cur.version,
      { data: { amount: 1001 } })).status).toBe(200);
    cur = await current(created.body.entity_id);
    expect(cur.data.payment_guard_status).toBe('amount_over_payable');
    expect(Number(cur.data.payment_guard_stamp_amount)).toBe(1001);
    expect((await patch(requester.api, 'invoices', cur.id, cur.version,
      { data: { amount: 500, invoice_state: 'Paid' } })).status).toBe(200);
    cur = await current(created.body.entity_id);
    expect(cur.data.payment_guard_stamp_state).toBe('Paid');
    expect(cur.data.payment_guard_previously_paid).toBe(true);
    expect((await patch(requester.api, 'invoices', cur.id, cur.version,
      { data: { invoice_state: 'Approved' } })).status).toBe(200);
    cur = await current(created.body.entity_id);
    expect(cur.data.server_payable_amount).toBeUndefined();
    expect(cur.data.payment_guard_status).toBeUndefined();
    expect(cur.data.payment_guard_stamp_state).toBeUndefined();
    expect(cur.data.payment_guard_previously_paid).toBe(true);
  });
});
