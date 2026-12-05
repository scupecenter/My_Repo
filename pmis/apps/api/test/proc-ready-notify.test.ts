import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { PROC, Team, approveAll, createRec, team } from './reg-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Migration 5070 (F6, deep review area 4): the optical-fiber ready-notify (0174) is applied to warehouse, issues, quality
 * and dismantle. When a Procurement record is approved, the entry holders of each of those registers on the site are told --
 * but only when the site has no current record of that register yet. Grid power stays parked per Q56: no gecol notify.
 */
let app: NestExpressApplication;
let db: PgClient;
let proc: Team;
let wh: Team;
let iss: Team;
let qua: Team;
let dis: Team;
let gecol: Team;
let order1: string;
let order1Rec: string;
let order2Rec: string;

const REGION = 6;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  proc = await team(app, db, 'procurement', 'procurement', REGION);
  wh = await team(app, db, 'warehouse', 'warehouse', REGION);
  iss = await team(app, db, 'issues', 'issues', REGION);
  qua = await team(app, db, 'quality', 'quality', REGION);
  dis = await team(app, db, 'dismantle', 'dismantle', REGION);
  gecol = await team(app, db, 'gecol', 'gecol', REGION);
  const site = proc.site;
  const o = await createRec({ ...proc, site }, { ...PROC, scope: 'CW', pr_no: 'PR-F6', po_wo_no: 'PO-F6', po_wo_date: '2026-01-06' }, { external_party_id: await partyWithContract(db, { scopes: ['CW'] }) });
  order1Rec = o.id as string;
  order1 = (await approveAll({ ...proc, site }, o.id, o.version)).entity_id as string;
});
afterAll(async () => { await db.end(); });

// scoped to one order's record id: parallel suites approve their own orders in the same region, and every approval notifies
const notes = async (userId: string, title: string, recId: string) =>
  (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'register_assigned' AND title = $2 AND link = '/registers/procurement/records/' || $3`, [userId, title, recId])).rows[0].n as number;

describe('procurement ready-notify', () => {
  it('tells the warehouse, issues, quality and dismantle entry holders when an order is approved, and never grid power', async () => {
    expect(order1).toBeTruthy();
    expect(await notes(wh.entry.user.id, 'Procurement approved: warehouse receipts can be entered', order1Rec)).toBe(1);
    expect(await notes(iss.entry.user.id, 'Procurement approved: issues can be entered', order1Rec)).toBe(1);
    expect(await notes(qua.entry.user.id, 'Procurement approved: quality inspections can be entered', order1Rec)).toBe(1);
    expect(await notes(dis.entry.user.id, 'Procurement approved: dismantle work can be entered', order1Rec)).toBe(1);
    expect(await notes(gecol.entry.user.id, 'Procurement approved: warehouse receipts can be entered', order1Rec)).toBe(0);
    const grid = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'register_assigned' AND link = '/registers/procurement/records/' || $2 AND title ILIKE '%gecol%'`, [gecol.entry.user.id, order1Rec])).rows[0].n as number;
    expect(grid).toBe(0);
  });

  it('does not repeat for a register that already has a current record on the site', async () => {
    // a current warehouse receipt now exists on the site (setup only: direct insert, no order named)
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, record_type)
       VALUES (gen_random_uuid(), 'warehouse', $1, $2, false, true, 'entry', 1, 3, 0, $3, '{"doc_no": "WH-F6"}'::jsonb, 'pl')`,
      [proc.site.id, REGION, wh.entry.user.id]);
    const o2 = await createRec({ ...proc, site: proc.site }, { ...PROC, scope: 'CW', pr_no: 'PR-F6B', po_wo_no: 'PO-F6B', po_wo_date: '2026-01-07' }, { external_party_id: await partyWithContract(db, { scopes: ['CW'] }) });
    order2Rec = o2.id as string;
    await approveAll({ ...proc, site: proc.site }, o2.id, o2.version);
    expect(await notes(wh.entry.user.id, 'Procurement approved: warehouse receipts can be entered', order2Rec)).toBe(0); // the guard held: a receipt exists
    expect(await notes(iss.entry.user.id, 'Procurement approved: issues can be entered', order2Rec)).toBe(1); // still nothing there: told again
  });
});
