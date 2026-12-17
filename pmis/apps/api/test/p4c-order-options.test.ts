import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, approveAll, createRec, otherSite, team } from './reg-helpers';
import { actor } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Behaviour of the order picker added by #266 (0.15.92): GET /registers/car_dispatcher/order-options and
 * GET /registers/financial_advances/order-options answer the approved, not cancelled, current Procurement orders through the same
 * wh_order_options as the Warehouse picker. The API gate is the caller's own module view (car_dispatcher or financial_advances);
 * the SQL still applies the Procurement view, so a caller without it sees an empty list rather than another module's data.
 * The register suites share the advisory lock 770101.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => {
  await db.end();
  await app.close();
});

type Option = { record_id: string; pr_no?: string; order_status?: string; external_party?: { name: string } };

describe('the order picker for car dispatcher and financial advances (0.15.92)', () => {
  it('lists only the approved, not cancelled orders of the site, gated by the own module and the Procurement view', async () => {
    const tP = await team(app, db, 'procurement', 'procurement', R);
    const party = await partyWithContract(db, { name: 'ContOpt-266' });
    const ok = await approveAll(tP, ...(await createRec(tP, { ...PROC, pr_no: 'OP-266-1', po_wo_no: 'PO-266-1', po_wo_date: '2026-01-15' }, { external_party_id: party }).then((r) => [r.id, r.version] as [string, number])));
    // a cancelled order, a draft order and an order of another site are not offered
    const cancelled = await approveAll(tP, ...(await createRec(tP, { ...PROC, pr_no: 'OP-266-2' }).then((r) => [r.id, r.version] as [string, number])));
    await db.query(`UPDATE register_records SET data = data || '{"order_status":"Cancelled"}'::jsonb WHERE id = $1`, [cancelled.id]);
    await createRec(tP, { ...PROC, pr_no: 'OP-266-3' });
    const tP2 = await otherSite(db, tP);
    await approveAll(tP2, ...(await createRec(tP2, { ...PROC, pr_no: 'OP-266-4' }).then((r) => [r.id, r.version] as [string, number])));

    const carViewer = await actor(app, db, { level: 'view', grants: [...G('car_dispatcher', 'view'), ...G('procurement', 'view')], regions: [R], modules: null });
    const res = await carViewer.api.call('get', `/registers/car_dispatcher/order-options?site_id=${tP.site.id}`);
    expect(res.status).toBe(200);
    const items = res.body.items as Option[];
    const mine = items.filter((x) => x.pr_no?.startsWith('OP-266-'));
    expect(mine.map((x) => x.pr_no)).toEqual(['OP-266-1']);
    expect(mine[0]?.external_party?.name).toBe('ContOpt-266');
    expect(mine[0]?.record_id).toBe(ok.id);

    // without a site the picker lists the orders of every region the caller reads
    const all = await carViewer.api.call('get', '/registers/car_dispatcher/order-options');
    expect((all.body.items as Option[]).some((x) => x.pr_no === 'OP-266-4')).toBe(true);

    // the financial advances picker answers the same list under its own module gate
    const finViewer = await actor(app, db, { level: 'view', grants: [...G('financial_advances', 'view'), ...G('procurement', 'view')], regions: [R], modules: null });
    const fin = await finViewer.api.call('get', `/registers/financial_advances/order-options?site_id=${tP.site.id}`);
    expect(fin.status).toBe(200);
    expect((fin.body.items as Option[]).some((x) => x.pr_no === 'OP-266-1')).toBe(true);

    // the SQL applies the Procurement view: the own module alone sees an empty list, not the orders
    const noProc = await actor(app, db, { level: 'view', grants: G('car_dispatcher', 'view'), regions: [R], modules: null });
    const empty = await noProc.api.call('get', `/registers/car_dispatcher/order-options?site_id=${tP.site.id}`);
    expect(empty.status).toBe(200);
    expect(empty.body.items).toEqual([]);

    // the own module gate: no car_dispatcher view, no picker
    const noModule = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [R], modules: null });
    const refused = await noModule.api.call('get', `/registers/car_dispatcher/order-options?site_id=${tP.site.id}`);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('module_forbidden');

    const bad = await carViewer.api.call('get', '/registers/car_dispatcher/order-options?site_id=not-a-uuid');
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('validation_failed');
    expect((bad.body.errors as { path: string }[])[0]?.path).toBe('/site_id');
  });
});
