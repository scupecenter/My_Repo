import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Budget report: actual cost = invoices + (disbursed - returned advances) (contract 0.15.1056, additive). The site line actual adds the net of the
 * site's approved advances (record type advance; returned = its settlement records) to the invoices (current, not Cancelled); `paid` counts the net
 * advances too. The split shows as `invoiced` and `advances` on the line and `advances_included` on the report. Advances count only for a caller who
 * also reads the Advances register in some region; otherwise `advances_included` is false and the actual stays invoices only. Party lines carry no
 * advances (an advance has no supplier). Rows follow the caller's regions on both registers.
 */
const REGION = 7;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noAdv: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  // reads the Invoices register in REGION but not the Advances register: the reader rule must drop the advances for this caller
  noAdv = await actor(app, db, { level: 'view', grants: G('invoices', 'view'), regions: [REGION], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('finance budget report: actual = invoices + net advances', () => {
  it('adds the net approved advances to the site line, only for a caller who reads the Advances register', async () => {
    const site = await makeSite(db, REGION, { prefix: 'FADV' });
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ('Budget advances party', 'cw_contractor', true) RETURNING id`)).rows[0].id as string;
    const put = await admin.api.call('put', '/settings/finance-budgets', {
      budgets: { currency: 'LYD', lines: [{ scope: 'site', ref: site.id, planned: 1000 }, { scope: 'party', ref: party, planned: 500 }] },
      reason: 'Budget for the advances test',
    });
    expect(put.status).toBe(200);

    const mkRec = (key: string, type: string | null, data: object, state = 'approved') =>
      db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, $5, 2, 2, 1, $6::jsonb, $7, now()) RETURNING entity_id::text AS entity_id`,
        [key, type, site.id, REGION, state, JSON.stringify(data), admin.user.id]);
    // invoices: current rows count, a Cancelled one does not, a Paid one is cash out
    await mkRec('invoices', null, { invoice_state: 'Received', received_date: '2026-11-20', amount: 70 });
    await mkRec('invoices', null, { invoice_state: 'Paid', received_date: '2026-09-01', amount: 30 });
    await mkRec('invoices', null, { invoice_state: 'Cancelled', received_date: '2026-09-02', amount: 999 });
    // a party invoice: the party line actual, never advances
    await mkRec('invoices', null, { invoice_state: 'Received', received_date: '2026-11-21', amount: 200, supplier_party_id: party });
    // advances: 100 disbursed, 40 returned by a settlement, a not-approved advance of 555 ignored
    const adv = await mkRec('financial_advances', 'advance', { advance_state: 'disbursed', disbursed_date: '2026-10-01', disbursed_amount: 100 });
    await mkRec('financial_advances', 'settlement', { advance_id: adv.rows[0].entity_id, returned_amount: 40 });
    await mkRec('financial_advances', 'advance', { advance_state: 'disbursed', disbursed_date: '2026-10-02', disbursed_amount: 555 }, 'entry');

    const full = await admin.api.call('get', '/finance-hub/budget');
    expect(full.status).toBe(200);
    expect(full.body.advances_included).toBe(true);
    const sLine = full.body.lines.find((l: { scope: string }) => l.scope === 'site');
    expect(sLine.invoiced).toBe(100);
    expect(sLine.advances).toBe(60);
    expect(sLine.actual).toBe(160);
    expect(sLine.paid).toBe(90);
    expect(sLine.open).toBe(70);
    const pLine = full.body.lines.find((l: { scope: string }) => l.scope === 'party');
    expect(pLine.invoiced).toBe(200);
    expect(pLine.advances).toBe(0);
    expect(pLine.actual).toBe(200);

    // the caller without the Advances register: invoices only, and the report says so
    const mine = await noAdv.api.call('get', '/finance-hub/budget');
    expect(mine.status).toBe(200);
    expect(mine.body.advances_included).toBe(false);
    const mLine = mine.body.lines.find((l: { scope: string }) => l.scope === 'site');
    expect(mLine.invoiced).toBe(100);
    expect(mLine.advances).toBe(0);
    expect(mLine.actual).toBe(100);
    expect(mLine.paid).toBe(30);
  });
});
