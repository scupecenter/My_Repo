import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * REG-LOOKUP-SEARCH (contract 0.15.4091, stacked on the lookup column PR): a lookup column joins global search and the register
 * list sort. The value is resolved live (reg_lookup_apply / reg_data_for), never stored: no stale copy, no trigger.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let t: Team;
let tp: Team;
const REASON = 'The owner asked for a new column';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  t = await team(app, db, 'gecol', 'gecol', 56);
  tp = await team(app, db, 'procurement', 'procurement', 56);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const addLookup = () => admin.api.call('post', '/registers/gecol/fields', { reason: REASON, code: 'lkx_po', label_en: 'PO of the linked order', field_type: 'lookup', lookup: { link_field: 'procurement_record_id', source_field: 'po_wo_no' } });
const mkProcurement = async (po: string) => {
  const r = await createRec(tp, { scope: 'CW', delivery: 'Outsourced', pr_no: `PR-LKS-${po}-${Date.now()}`, pr_date: '2026-01-05', order_status: 'Open', po_wo_no: po });
  return approveAll(tp, r.entity_id, r.version_no ?? 1);
};

describe('a lookup column in global search and the list sort', () => {
  it('is created, found by its resolved value in /search, and sorts the register list both ways', async () => {
    const add = await addLookup();
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    // two approved orders and one GECOL record per site, linked; creation order is the reverse of the PO order
    const pb = await mkProcurement('PO-LKS-BBB');
    const pa = await mkProcurement('PO-LKS-AAA');
    const recB = await createRec(t, { pr_no: `GC-LKS-B-${Date.now()}`, request_date: '2026-01-05', procurement_record_id: pb.entity_id });
    expect(recB.entity_id).toBeTruthy();
    const site2 = (await db.query(`INSERT INTO sites (site_code, name, region_id, is_active) VALUES ($1, $2, 56, true) RETURNING id::text AS id`, [`SLKS2-${Date.now()}`, 'Lookup sort second site'])).rows[0];
    const recA = await t.entry.api.call('post', recPath('gecol'), { site_id: site2.id, data: { pr_no: `GC-LKS-A-${Date.now()}`, request_date: '2026-01-05', procurement_record_id: pa.entity_id } });
    expect(recA.status, JSON.stringify(recA.body)).toBeLessThan(300);

    // global search finds the GECOL record by the PO number of its linked order (the value is not stored on the record)
    const found = await admin.api.call('get', `/search?q=${encodeURIComponent('PO-LKS-AAA')}&types=registers`);
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    const hits = JSON.stringify(found.body.groups ?? []);
    expect(hits).toContain('/registers/gecol');

    // the list sorts by the resolved value, ascending and descending; an unknown field is refused
    const asc = await admin.api.call('get', `${recPath('gecol')}?sort=lkx_po&limit=50`);
    expect(asc.status, JSON.stringify(asc.body)).toBe(200);
    const ascVals = (asc.body.items as Record<string, any>[]).filter((x) => x.data?.lkx_po?.startsWith?.('PO-LKS-')).map((x) => x.data.lkx_po);
    expect(ascVals).toEqual([...ascVals].sort());
    const desc = await admin.api.call('get', `${recPath('gecol')}?sort=-lkx_po&limit=50`);
    const descVals = (desc.body.items as Record<string, any>[]).filter((x) => x.data?.lkx_po?.startsWith?.('PO-LKS-')).map((x) => x.data.lkx_po);
    expect(descVals).toEqual([...ascVals].sort().reverse());
    expect(descVals.length).toBeGreaterThanOrEqual(2);
    expect((await admin.api.call('get', `${recPath('gecol')}?sort=no_such_column`)).status).toBe(422);
    // nothing is stored: the column never lands in register_records.data
    const stored = (await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'gecol' AND data ? 'lkx_po'`)).rows[0];
    expect(stored.n).toBe(0);
  });
});
