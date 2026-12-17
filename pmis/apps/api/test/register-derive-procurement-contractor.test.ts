import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, GECOL, HLC, HLC_PR, PROC, approveAll, createRec, otherSite, recPath, regCell, team } from './reg-helpers';
import { actor } from './wf-helpers';
import { partyWithContract } from './p4b-helpers';

/**
 * Behaviour of the derive rule behind #249 (0.15.89, delivered through derive_values of 0363): a power or optical-fiber record shows the Procurement
 * contractor without storing it. An optical-fiber record links to the optical-fiber-scope Procurement order of its site (the trigger reg_hlc_link_pr fills
 * data.procurement_record_id) and shows that order's company; a power record, and an optical-fiber record on a site with no optical-fiber-scope order, show
 * the latest approved current Procurement order of the same site that names a company. Draft orders and the orders of another site never
 * leak in. Read only. The register suites share the advisory lock 770101.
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

type Item = { id: string; procurement_contractor?: { id: string; name: string; type: string } };
const find = (items: Item[], id: string): Item | undefined => items.find((x) => x.id === id);

describe('the Procurement contractor of a power / optical-fiber record (0.15.89)', () => {
  it('is the linked order company for optical-fiber, else the latest approved same-site order with a company, and nothing else', async () => {
    const tG = await team(app, db, 'gecol', 'gecol', R);
    const tH = await team(app, db, 'hlc', 'hlc', R);
    const tP = await team(app, db, 'procurement', 'procurement', R);
    // optical-fiber-scope orders are gated by their own Matrix row (0042)
    const hEntry = await actor(app, db, { level: 'entry', grants: G('procurement', 'view', 'create', 'edit'), regions: [R], modules: null });
    const hApprove = await actor(app, db, { level: 'approve', grants: G('procurement', 'view', 'approve'), regions: [R], modules: null });
    await regCell(db, 'procurement_hlc', R, 'entry', { user: [hEntry.user.id] });
    await regCell(db, 'procurement_hlc', R, 'approve', { user: [hApprove.user.id] });
    const tPH = { ...tP, entry: hEntry, review: hApprove, approve: hApprove };

    const partyA = await partyWithContract(db, { name: 'ContA-249' });
    const partyB = await partyWithContract(db, { name: 'ContB-249' });
    const partyC = await partyWithContract(db, { name: 'ContC-249' });
    const partyD = await partyWithContract(db, { name: 'ContD-249' });

    // the site's optical-fiber-scope order (company A, the older approval) and a scope-CW order (company B, the newer approval);
    // approval timestamps are fixed so the "latest" is deterministic
    const pa = await approveAll(tPH, ...(await createRec(tPH, { ...HLC_PR, pr_no: 'PC-249-A' }, { external_party_id: partyA }).then((r) => [r.id, r.version] as [string, number])));
    const pb = await approveAll(tP, ...(await createRec(tP, { ...PROC, pr_no: 'PC-249-B' }, { external_party_id: partyB }).then((r) => [r.id, r.version] as [string, number])));
    const entityOf = async (id: string): Promise<string> => (await db.query<{ entity_id: string }>('SELECT entity_id FROM register_records WHERE id = $1', [id])).rows[0]!.entity_id;
    await db.query(`UPDATE register_records SET approved_at = '2026-01-10'::timestamptz WHERE entity_id = $1`, [await entityOf(pa.id)]);
    await db.query(`UPDATE register_records SET approved_at = '2026-01-20'::timestamptz WHERE entity_id = $1`, [await entityOf(pb.id)]);
    // a draft order with a third company must not count
    await createRec(tP, { ...PROC, pr_no: 'PC-249-C' }, { external_party_id: partyC });
    // an approved order of ANOTHER site, the newest of all, must not count on this site
    const tP2 = await otherSite(db, tP);
    const pd = await approveAll(tP2, ...(await createRec(tP2, { ...PROC, pr_no: 'PC-249-D' }, { external_party_id: partyD }).then((r) => [r.id, r.version] as [string, number])));
    await db.query(`UPDATE register_records SET approved_at = '2026-02-01'::timestamptz WHERE entity_id = $1`, [await entityOf(pd.id)]);

    const g = await createRec(tG, { ...GECOL, pr_no: 'GP-249' }, { site_id: tP.site.id });
    const hLinked = await createRec(tH, { ...HLC }, { site_id: tP.site.id });
    const hNoLink = await createRec(tH, { ...HLC, link_received_date: '2026-01-06' }, { site_id: tP2.site.id });

    // the optical-fiber record of the first site is linked to the optical-fiber-scope order by the trigger
    const linked = await db.query<{ v: string | null }>(`SELECT data ->> 'procurement_record_id' AS v FROM register_records WHERE id = $1`, [hLinked.id]);
    expect(linked.rows[0]?.v).toBe(pa.id);

    const gList = (await tG.entry.api.call('get', recPath('gecol'))).body.items as Item[];
    expect(find(gList, g.id)?.procurement_contractor?.name).toBe('ContB-249');

    const hList = (await tH.entry.api.call('get', recPath('hlc'))).body.items as Item[];
    expect(find(hList, hLinked.id)?.procurement_contractor?.name).toBe('ContA-249');
    // no optical-fiber-scope order on the second site: the latest approved same-site order (company D) shows
    expect(find(hList, hNoLink.id)?.procurement_contractor?.name).toBe('ContD-249');

    // the derived value is also on the single-record read
    const one = (await tG.entry.api.call('get', recPath('gecol', g.id))).body as Item;
    expect(one.procurement_contractor?.name).toBe('ContB-249');
  });
});
