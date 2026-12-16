import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 9613, contract 0.15.9613 (PMO-07 Finance): external funding, multi-currency, CapEx/OpEx and ledger
 * reconciliation. The setting `pmo.finance` is guarded and audited; the FX door converts direct, then by the
 * reciprocal, else NULL (never a guess); funding totals convert every disbursement and go NULL when a rate is
 * missing; a ledger match needs a current, uncancelled invoice, follows the sign of the entry, never passes the
 * entry amount, and when matching is required equals the converted invoice amount within the tolerance.
 * This PR adds finance features, not earned-value validation: the budget report EVM figures are unchanged.
 */
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
// A failed assertion must never leak its transaction (and its settings) into the next test.
afterEach(async () => {
  await db.query('ROLLBACK').catch(() => undefined);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const fails = async (run: () => Promise<unknown>, re: RegExp) => {
  await db.query('SAVEPOINT s');
  await expect(run()).rejects.toThrow(re);
  await db.query('ROLLBACK TO s');
};

describe('pmo finance (9613)', () => {
  it('settings: guarded, validated, versioned, audited; FX converts direct, reciprocal, else NULL', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const cur = (await db.query('SELECT pmo07_finance_settings_json() AS j')).rows[0].j as { base_currency: string; match_tolerance_pct: number; require_invoice_match: boolean; pmo_type: string; version: number };
    expect(cur.base_currency).toBe('LYD');
    expect(cur.match_tolerance_pct).toBe(5);
    expect(cur.require_invoice_match).toBe(true);
    expect(cur.pmo_type).toBe('controlling');
    const save = (s: unknown, reason: string | null = 'set the finance base', version: number | null = null) =>
      db.query('SELECT admin_set_pmo_finance($1::jsonb, $2, $3::int) AS j', [JSON.stringify(s), reason, version]);
    await fails(() => save({ base_currency: 'LYD', match_tolerance_pct: 5, require_invoice_match: true }, null), /reason/i);
    await fails(() => save({ base_currency: 'lyd', match_tolerance_pct: 5, require_invoice_match: true }), /validation/i);
    await fails(() => save({ base_currency: 'LYD', match_tolerance_pct: 101, require_invoice_match: true }), /validation/i);
    await fails(() => save({ base_currency: 'LYD', match_tolerance_pct: 5, require_invoice_match: true, pmo_type: 'directive' }), /validation/i);
    const ok = await save({ base_currency: 'USD', match_tolerance_pct: 5, require_invoice_match: true }, 'set the finance base', cur.version);
    const j = ok.rows[0].j as { base_currency: string; version: number };
    expect(j.base_currency).toBe('USD');
    await fails(() => save({ base_currency: 'USD', match_tolerance_pct: 5, require_invoice_match: true }, 'again', j.version), /transition|already/i);
    await fails(() => save({ base_currency: 'EUR', match_tolerance_pct: 5, require_invoice_match: true }, 'again', j.version + 99), /precondition/i);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'pmo_finance_update'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);

    // FX: EUR -> USD 1.1, USD -> LYD 4.8, both from 2026-01-01.
    await db.query(`SELECT pmo07_fx_rate_upsert('EUR', 'USD', 1.1, '2026-01-01', 'test', 'seed the rate')`);
    await db.query(`SELECT pmo07_fx_rate_upsert('USD', 'LYD', 4.8, '2026-01-01', 'test', 'seed the rate')`);
    const conv = async (amount: number, from: string, to: string, on: string) => {
      const v = (await db.query('SELECT pmo07_fx_convert($1, $2, $3, $4::date) AS v', [amount, from, to, on])).rows[0].v as string | null;
      return v === null ? null : Number(v);
    };
    expect(await conv(100, 'USD', 'LYD', '2026-06-01')).toBe(480);
    expect(await conv(480, 'LYD', 'USD', '2026-06-01')).toBe(100);
    // Reciprocal conversion divides by the stored rate: 1,000,000 / 4.8 = 208333.33, never 208333.00
    // (the rounded reciprocal 0.208333 would lose the 33 cents).
    expect(await conv(1000000, 'LYD', 'USD', '2026-06-01')).toBe(208333.33);
    expect(await conv(100, 'USD', 'GBP', '2026-06-01')).toBeNull();
    expect(await conv(100, 'USD', 'EUR', '2026-06-01')).toBeCloseTo(90.91, 2);
    await db.query('ROLLBACK');
  });

  it('funding: committed and disbursed totals convert every disbursement; a closed source takes no more', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(`SELECT pmo07_fx_rate_upsert('EUR', 'USD', 1.1, '2026-01-01', 'test', 'seed the rate')`);
    await db.query(`SELECT pmo07_fx_rate_upsert('USD', 'LYD', 4.8, '2026-01-01', 'test', 'seed the rate')`);
    const site = await makeSite(db, 5, { prefix: 'PMO7' });
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ('PMO-07 funder', 'cw_contractor', true) RETURNING id`)).rows[0].id as string;
    const created = await db.query(
      `SELECT pmo07_funding_create('Grant A', $1::uuid, $2::uuid, NULL, 'USD', 10000, NULL, 'record the grant') AS j`,
      [party, site.id]);
    const src = created.rows[0].j as { id: string; committed_amount: number; disbursed: number; remaining: number };
    expect(src.committed_amount).toBe(10000);
    expect(src.disbursed).toBe(0);
    await db.query(`SELECT pmo07_disbursement_add($1::uuid, 3000, 'EUR', '2026-06-01', NULL, 'first tranche')`, [src.id]);
    await db.query(`SELECT pmo07_disbursement_add($1::uuid, 1800, 'USD', '2026-06-02', NULL, 'second tranche')`, [src.id]);
    const row = (await db.query('SELECT pmo07_funding_row($1::uuid) AS j', [src.id])).rows[0].j as {
      disbursed: number; disbursed_base: number; remaining: number; remaining_base: number; rates_missing: boolean;
    };
    // 3000 EUR at 1.1 = 3300 USD, plus 1800 USD = 5100 USD; at 4.8 = 24480 LYD.
    expect(row.disbursed).toBe(5100);
    expect(row.disbursed_base).toBe(24480);
    expect(row.remaining).toBe(4900);
    expect(row.remaining_base).toBe(23520);
    expect(row.rates_missing).toBe(false);
    await fails(() => db.query(`SELECT pmo07_disbursement_add($1::uuid, 10, 'USD', '2999-01-01', NULL, 'future money')`, [src.id]), /validation/i);
    await db.query(`SELECT pmo07_funding_update($1::uuid, 'closed', NULL, 'close the grant')`, [src.id]);
    await fails(() => db.query(`SELECT pmo07_disbursement_add($1::uuid, 10, 'USD', '2026-06-03', NULL, 'too late')`, [src.id]), /validation|closed/i);
    // P0-9: contract_ref is a solid uuid reference, never free text. With #3867 merged,
    // pmo_contracts exists, so an unknown uuid is refused and a real contract resolves.
    await fails(() => db.query(
      `SELECT pmo07_funding_create('Grant B', $1::uuid, $2::uuid, 'CONTRACT-123', 'USD', 100, NULL, 'free text ref')`, [party, site.id]), /validation/i);
    await fails(() => db.query(
      `SELECT pmo07_funding_create('Grant B2', $1::uuid, $2::uuid, '00000000-0000-4000-8000-000000000001', 'USD', 100, NULL, 'unknown contract')`, [party, site.id]), /validation/i);
    const contract = (await db.query(
      `INSERT INTO pmo_contracts (contract_ref, title_en) VALUES ('PMO7-FIN-TEST-1', 'Finance test contract') RETURNING id`)).rows[0].id as string;
    const withRef = (await db.query(
      `SELECT pmo07_funding_create('Grant C', $1::uuid, $2::uuid, $3, 'USD', 100, NULL, 'uuid ref') AS j`,
      [party, site.id, contract])).rows[0].j as { contract_ref: string; contract_ref_basis: string };
    expect(withRef.contract_ref).toBe(contract);
    expect(withRef.contract_ref_basis).toBe('pmo_contract');
    await db.query('ROLLBACK');
  });

  it('cost class: a budget line is capex or opex, and the report carries it with class totals', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, 5, { prefix: 'PMO7' });
    await fails(() => db.query(`SELECT pmo07_cost_class_set('site', $1::uuid, 'other', 'bad class')`, [site.id]), /validation/i);
    const row = (await db.query(`SELECT pmo07_cost_class_set('site', $1::uuid, 'capex', 'class the line') AS j`, [site.id])).rows[0].j as { scope: string; cost_class: string };
    expect(row).toMatchObject({ scope: 'site', cost_class: 'capex' });
    const all = (await db.query('SELECT pmo07_cost_classes_json() AS j')).rows[0].j as { classes: { ref: string; cost_class: string }[] };
    expect(all.classes.some((c) => c.ref.toLowerCase() === site.id.toLowerCase() && c.cost_class === 'capex')).toBe(true);
    await db.query('ROLLBACK');
  });

  it('ledger: an entry matches a current invoice within tolerance, and unmatching restores it', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    // The invoice amount is read in the budgets currency: fix it to USD inside this transaction.
    const bud = (await db.query('SELECT finance_budgets_json() AS j')).rows[0].j as { budgets: { currency: string } };
    if (bud.budgets.currency !== 'USD') {
      await db.query(`SELECT admin_set_finance_budgets('{"currency": "USD", "lines": []}'::jsonb, 'fix the currency for the match', NULL)`);
    }
    const site = await makeSite(db, 5, { prefix: 'PMO7' });
    const srow = (await db.query(`SELECT id, region_id FROM sites WHERE id = $1`, [site.id])).rows[0] as { id: string; region_id: number };
    const inv = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
       VALUES (gen_random_uuid(), 'invoices', NULL, $1, $2, false, true, 'approved', 2, 2, 1, $3::jsonb, $4, now()) RETURNING entity_id`,
      [srow.id, srow.region_id, JSON.stringify({ invoice_state: 'Received', received_date: '2026-11-20', due_date: '2026-12-01', amount: 100 }), adminId])).rows[0].entity_id as string;
    const entry = (await db.query(
      `SELECT pmo07_ledger_entry_add('manual', $1, '2026-11-21', 100, 'USD', NULL, 'record the entry') AS j`,
      [`PMO07-${randomUUID().slice(0, 8)}`])).rows[0].j as { id: string; status: string };
    expect(entry.status).toBe('unmatched');
    await fails(() => db.query(`SELECT pmo07_ledger_match($1::uuid, $2::uuid, 200, NULL, 'too much')`, [entry.id, inv]), /validation|exceeds/i);
    await fails(() => db.query(`SELECT pmo07_ledger_match($1::uuid, $2::uuid, -100, NULL, 'wrong sign')`, [entry.id, inv]), /validation/i);
    const matched = (await db.query(`SELECT pmo07_ledger_match($1::uuid, $2::uuid, 100, NULL, 'match the invoice') AS j`, [entry.id, inv])).rows[0].j as {
      status: string; matched_total: number; matches: { id: string }[];
    };
    expect(matched.status).toBe('matched');
    expect(matched.matched_total).toBe(100);
    const matchId = matched.matches[0]!.id;
    const undone = (await db.query(`SELECT pmo07_ledger_unmatch($1::uuid, 'wrong invoice') AS j`, [matchId])).rows[0].j as { removed: boolean };
    expect(undone.removed).toBe(true);
    const again = (await db.query('SELECT pmo07_ledger_entry_row($1::uuid) AS j', [entry.id])).rows[0].j as { status: string };
    expect(again.status).toBe('unmatched');
    // A negative entry matches the same positive invoice by magnitude, with its own sign.
    const neg = (await db.query(
      `SELECT pmo07_ledger_entry_add('manual', $1, '2026-11-21', -100, 'USD', NULL, 'record the negative entry') AS j`,
      [`PMO07-NEG-${randomUUID().slice(0, 8)}`])).rows[0].j as { id: string };
    const negMatched = (await db.query(`SELECT pmo07_ledger_match($1::uuid, $2::uuid, -100, NULL, 'match by magnitude') AS j`, [neg.id, inv])).rows[0].j as { status: string; matched_total: number };
    expect(negMatched.status).toBe('matched');
    expect(negMatched.matched_total).toBe(-100);
    await db.query('ROLLBACK');
  });

  it('HTTP: settings need an admin and a reason; a plain user gets 403s and an unavailable ledger', async () => {
    const get = await admin.api.call('get', '/settings/pmo-finance');
    expect(get.status).toBe(200);
    expect(get.body.base_currency).toBe('LYD');
    expect(get.body.match_tolerance_pct).toBe(5);
    expect(get.body.require_invoice_match).toBe(true);
    expect(get.body.pmo_type).toBe('controlling');
    expect(get.headers.etag).toBeTruthy();
    const bad = await admin.api.call('put', '/settings/pmo-finance', { base_currency: 'USD', match_tolerance_pct: 5, require_invoice_match: true }, { 'If-Match': '1' });
    expect([400, 412, 422]).toContain(bad.status);
    const put = await admin.api.call('put', '/settings/pmo-finance',
      { reason: 'Switch the base to euro for the test', base_currency: 'EUR', match_tolerance_pct: 5, require_invoice_match: true },
      { 'If-Match': String(get.headers.etag) });
    expect(put.status).toBe(200);
    expect(put.body.base_currency).toBe('EUR');
    const back = await admin.api.call('put', '/settings/pmo-finance',
      { reason: 'Back to the dinar', base_currency: 'LYD', match_tolerance_pct: 5, require_invoice_match: true },
      { 'If-Match': String(put.headers.etag) });
    expect(back.status).toBe(200);
    expect((await plain.api.call('put', '/settings/pmo-finance', { reason: 'No', base_currency: 'USD', match_tolerance_pct: 5, require_invoice_match: true })).status).toBe(403);
    expect((await plain.api.call('get', '/pmo-finance/ledger')).body.available).toBe(false);
    expect((await plain.api.call('get', '/pmo-finance/ledger/reconciliation')).body.available).toBe(false);
    expect((await admin.api.call('get', '/pmo-finance/ledger')).status).toBe(200);
    expect((await admin.api.call('get', '/pmo-finance/ledger/reconciliation')).status).toBe(200);
    expect((await plain.api.call('post', '/pmo-finance/funding', { reason: 'No', name: 'X', currency: 'USD', committed_amount: 1 })).status).toBe(403);
    expect((await plain.api.call('post', '/pmo-finance/fx-rates', { reason: 'No', from_currency: 'USD', to_currency: 'EUR', rate: 1, effective_date: '2026-01-01' })).status).toBe(403);
  });

  it('HTTP: funding, FX and a ledger match flow end to end', async () => {
    const budgets = (await admin.api.call('get', '/settings/finance-budgets')).body as { budgets: { currency: string } };
    const cur = budgets.budgets.currency;
    const name = `PMO-07 HTTP ${randomUUID().slice(0, 8)}`;
    const created = await admin.api.call('post', '/pmo-finance/funding', { reason: 'Record the HTTP grant', name, currency: cur, committed_amount: 500 });
    expect(created.status).toBe(200);
    const id = created.body.id as string;
    const disb = await admin.api.call('post', `/pmo-finance/funding/${id}/disbursements`, { reason: 'First HTTP tranche', amount: 200, currency: cur, received_date: '2026-11-20' });
    expect(disb.status).toBe(200);
    expect(disb.body.disbursed).toBe(200);
    expect(disb.body.remaining).toBe(300);
    const fx = await admin.api.call('post', '/pmo-finance/fx-rates', { reason: 'Seed an HTTP rate', from_currency: 'USD', to_currency: 'EUR', rate: 0.9, effective_date: '2026-01-01' });
    expect(fx.status).toBe(200);
    expect(fx.body.rate).toBe(0.9);
    const ref = `PMO07-HTTP-${randomUUID().slice(0, 8)}`;
    const entry = await admin.api.call('post', '/pmo-finance/ledger/entries', { reason: 'Record the HTTP entry', source: 'manual', entry_ref: ref, entry_date: '2026-11-21', amount: 100, currency: cur });
    expect(entry.status).toBe(200);
    expect(entry.body.status).toBe('unmatched');
    const site = await makeSite(db, 5, { prefix: 'PMO7' });
    const srow = (await db.query(`SELECT id, region_id FROM sites WHERE id = $1`, [site.id])).rows[0] as { id: string; region_id: number };
    const inv = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
       VALUES (gen_random_uuid(), 'invoices', NULL, $1, $2, false, true, 'approved', 2, 2, 1, $3::jsonb, $4, now()) RETURNING entity_id`,
      [srow.id, srow.region_id, JSON.stringify({ invoice_state: 'Received', received_date: '2026-11-20', due_date: '2026-12-01', amount: 100 }), adminId])).rows[0].entity_id as string;
    const match = await admin.api.call('post', `/pmo-finance/ledger/entries/${entry.body.id}/matches`, { reason: 'Match the HTTP invoice', invoice_entity_id: inv, amount: 100 });
    expect(match.status).toBe(200);
    expect(match.body.status).toBe('matched');
    const recon = await admin.api.call('get', '/pmo-finance/ledger/reconciliation');
    expect(recon.status).toBe(200);
    expect(recon.body.totals.matched).toBeGreaterThanOrEqual(1);
    const unmatch = await admin.api.call('post', `/pmo-finance/ledger/matches/${match.body.matches[0].id}/unmatch`, { reason: 'Wrong invoice after all' });
    expect(unmatch.status).toBe(200);
    expect(unmatch.body.removed).toBe(true);
  });
});
