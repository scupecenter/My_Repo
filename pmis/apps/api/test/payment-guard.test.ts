import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { patch, recPath } from './reg-helpers';
import { Actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * SEC-VIDEO14-P4 (Ahmed decision 957), sham_app surface: the payable amount is
 * recalculated server-side, payment blocking is ON by default, an invoice
 * with no order/contract is blocked, and only a dual-approved exception with
 * a recorded reason lets one payment through, once.
 */
let app: NestExpressApplication;
let db: PgClient;
let requester: Actor;
let approver1: Actor;
let approver2: Actor;
let siteId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  requester = await plainAdmin(app, db);
  approver1 = await plainAdmin(app, db);
  approver2 = await plainAdmin(app, db);
  siteId = (await makeSite(db, 5)).id;
  const restore = await requester.api.call('post', '/finance-hub/payment-guard/settings/restore-defaults',
    { reason: 'SEC-VIDEO14-P4 test: secure defaults' });
  expect(restore.status).toBe(200);
}, 600_000);
afterAll(async () => {
  await db.end();
  await app.close();
});

const invoice = (no: string, amount: number, state = 'Received') => ({
  invoice_no: no, invoice_date: '2026-11-20', amount, invoice_state: state, currency: 'LYD',
});

describe('payment guard (SEC-VIDEO14-P4)', () => {
  it('settings default secure and are RBAC-guarded with audit', async () => {
    const got = await requester.api.call('get', '/finance-hub/payment-guard/settings');
    expect(got.status).toBe(200);
    expect(got.body.settings).toMatchObject({
      block_payment: true, require_order_or_contract: true, require_receipt: true,
      payment_milestones: true, exception_required_approvals: 2,
    });
    expect(got.body.defaults.block_payment).toBe(true);
    const bad = await requester.api.call('put', '/finance-hub/payment-guard/settings', {
      reason: 'single approval attempt',
      settings: { ...got.body.settings, exception_required_approvals: 1 },
    });
    expect(bad.status).toBe(422);
    const reg = await db.query(
      `SELECT key, owner_door, screen FROM settings_registry WHERE key = 'finance.payment_guard'`);
    expect(reg.rows).toEqual([{ key: 'finance.payment_guard', owner_door: 'admin_save_setting', screen: '/settings/finance-hub' }]);
  });

  it('an invoice with no order or contract cannot be saved as Paid by default', async () => {
    const res = await requester.api.call('post', recPath('invoices'),
      { site_id: siteId, data: invoice(`PG-NOPO-${Date.now()}`, 100, 'Paid') });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('payment_blocked');
  });

  it('dual approval: self and single approval fail, two distinct approvers with reasons pass once', async () => {
    const created = await requester.api.call('post', recPath('invoices'),
      { site_id: siteId, data: invoice(`PG-EXC-${Date.now()}`, 100) });
    expect(created.status).toBe(201);
    const entityId = created.body.entity_id as string;
    const exc = await requester.api.call('post', '/finance-hub/payment-guard/exceptions', {
      invoice_entity_id: entityId, amount: 100, currency: 'LYD',
      reason: 'Urgent supplier payment without an order, documented for audit.',
    });
    expect(exc.status).toBe(201);
    const id = exc.body.id as string;
    const self = await requester.api.call('post', `/finance-hub/payment-guard/exceptions/${id}/approve`,
      { reason: 'Approving my own exception request.' });
    expect(self.status).not.toBe(200);
    const one = await approver1.api.call('post', `/finance-hub/payment-guard/exceptions/${id}/approve`,
      { reason: 'First independent approval after checking the documents.' });
    expect(one.status).toBe(200);
    expect(one.body.status).toBe('pending');
    const stillBlocked = await patch(requester.api, 'invoices', created.body.id, created.body.version,
      { data: { invoice_state: 'Paid' } });
    expect(stillBlocked.status).toBe(422);
    const again = await approver1.api.call('post', `/finance-hub/payment-guard/exceptions/${id}/approve`,
      { reason: 'Second approval by the same person must fail.' });
    expect(again.status).not.toBe(200);
    const two = await approver2.api.call('post', `/finance-hub/payment-guard/exceptions/${id}/approve`,
      { reason: 'Second independent approval after checking the documents.' });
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
    expect((list.body.items as { id: string; status: string }[]).find((e) => e.id === id)?.status).toBe('used');
  });
});
