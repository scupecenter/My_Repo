import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, HLC, createRec, team } from './reg-helpers';
import { actor, makeSite } from './wf-helpers';

/**
 * Behaviour of the HLC fiber position card of GET /dashboard/ops (#287, item 4, 0.15.201, migration 0302): the active, not cancelled
 * sites with the HLC fiber scope are counted as in service, waiting (with the age since the request date), installed but not in
 * service, or without any HLC record. The section is available only to a caller with the HLC view, and the region filter narrows it.
 * Shares the advisory lock 770101 with the register suites so the region stays undisturbed.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 4;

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

type HlcSection = {
  available: boolean;
  in_scope: number | null;
  in_service: number | null;
  waiting: { total: number; oldest_days: number | null; buckets: { key: string; count: number }[] } | null;
  no_record: number | null;
  installed_not_in_service: number | null;
};

describe('the HLC fiber position of GET /dashboard/ops (0.15.201)', () => {
  it('counts the fiber sites by their HLC record state, scoped to the caller and the region filter', async () => {
    const [s1, s2, s3, s4] = await Promise.all([makeSite(db, R, { prefix: 'FIB1' }), makeSite(db, R, { prefix: 'FIB2' }), makeSite(db, R, { prefix: 'FIB3' }), makeSite(db, R, { prefix: 'FIB4' })]);
    const sOff = await makeSite(db, R, { prefix: 'FIB0' });
    const sGone = await makeSite(db, R, { prefix: 'FIBX', status: 'cancelled' });
    for (const s of [s1, s2, s3, s4, sGone]) await db.query(`UPDATE sites SET scope_hlc_fiber = 'yes' WHERE id = $1`, [s.id]);

    const tH = await team(app, db, 'hlc', 'hlc', R);
    // in service, waiting 40 days, installed but not in service; s4 has no record at all
    await createRec(tH, { ...HLC }, { site_id: s1.id });
    await db.query(`UPDATE hlc_records SET in_service_date = CURRENT_DATE - 1 WHERE site_id = $1`, [s1.id]);
    await createRec(tH, { ...HLC }, { site_id: s2.id });
    await db.query(`UPDATE hlc_records SET request_date = CURRENT_DATE - 40 WHERE site_id = $1`, [s2.id]);
    await createRec(tH, { ...HLC }, { site_id: s3.id });
    await db.query(`UPDATE hlc_records SET installation_date = CURRENT_DATE - 5 WHERE site_id = $1`, [s3.id]);
    void sOff;

    const viewer = await actor(app, db, { level: 'view', grants: [...G('dashboard', 'view'), ...G('hlc', 'view')], regions: [R], modules: null });
    const res = await viewer.api.call('get', '/dashboard/ops');
    expect(res.status).toBe(200);
    const hlc = res.body.gecol_hlc.hlc as HlcSection;
    expect(hlc.available).toBe(true);
    expect(hlc.in_scope).toBe(4);
    expect(hlc.in_service).toBe(1);
    expect(hlc.no_record).toBe(1);
    expect(hlc.installed_not_in_service).toBe(1);
    expect(hlc.waiting?.total).toBe(1); // s3 has no request date and no linked order, so it has no age to bucket
    expect(hlc.waiting?.oldest_days).toBe(40);
    expect(hlc.waiting?.buckets.find((b) => b.key === 'over_30')?.count).toBe(1);

    // the region filter narrows the same section
    const filtered = await viewer.api.call('get', `/dashboard/ops?region_id=${R}`);
    expect((filtered.body.gecol_hlc.hlc as HlcSection).in_scope).toBe(4);
    const empty = await viewer.api.call('get', '/dashboard/ops?region_id=99');
    expect((empty.body.gecol_hlc.hlc as HlcSection).in_scope).toBe(0);

    // without the HLC view the section says it is not available and carries no numbers
    const noHlc = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [R], modules: null });
    const denied = await noHlc.api.call('get', '/dashboard/ops');
    const section = denied.body.gecol_hlc.hlc as HlcSection;
    expect(section.available).toBe(false);
    expect(section.in_scope).toBeNull();
    expect(section.in_service).toBeNull();
    expect(section.waiting).toBeNull();
  });
});
