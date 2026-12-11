import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allLocked, approve, q, wd } from './calc-helpers';
import { startApp } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';
import type { Site } from './wf-helpers';

/**
 * D40 (migration 5080): the end-to-end CW bounds E2E-B1 11-23, E2E-B2 22-38 and E2E-B3 38-62 as data in sla_e2e_bounds, edited in Settings
 * (admin, step-up, reason, If-Match, audited) and evaluated per site by sla_e2e_b. No B-5 (STA / ST) bound is added when the site has an analysis.
 * Runs in the default database; the bounds are restored after the suite.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;
let noSites: Actor;
const REASON = 'D40 bounds reviewed with the PM';
const SEED = [
  { sla_code: 'E2E-B1', min_working_days: 11, max_working_days: 23 },
  { sla_code: 'E2E-B2', min_working_days: 22, max_working_days: 38 },
  { sla_code: 'E2E-B3', min_working_days: 38, max_working_days: 62 },
];

beforeAll(async () => {
  app = await startApp();
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL });
  await db.connect();
  admin = await plainAdmin(app, db, true);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'entry' });
  noSites = await actor(app, db, { level: 'entry', grants: [['approvals', 'view']] });
});
afterAll(async () => {
  for (const b of SEED) await db.query('UPDATE sla_e2e_bounds SET min_working_days = $2, max_working_days = $3 WHERE sla_code = $1', [b.sla_code, b.min_working_days, b.max_working_days]);
  await db.end();
  await app.close();
});

const site = async (set: string, outsourced = false): Promise<Site> => {
  const s = await makeSite(db, 5, { prefix: 'E2E' });
  await db.query(`UPDATE sites SET ${set}, cw_delivery_model = $2 WHERE id = $1`, [s.id, outsourced ? 'outsourced' : 'internal']);
  return s;
};
const e2e = async (s: Site): Promise<Record<string, unknown>> => {
  const r = await admin.api.call('get', `/sites/${s.id}/sla-e2e`);
  expect(r.status).toBe(200);
  return r.body as Record<string, unknown>;
};

/**
 * Open age of a start date as the shared calendar engine reports it (rules.md §3: the start day is not counted).
 * A start n working days ago is n on a working day and n − 1 when today is a Friday or Saturday: the weekend
 * contributes no working day, so a hardcoded n only holds Sun–Thu and the suite failed every Fri/Sat.
 */
const openAge = async (start: string): Promise<number> =>
  Number((await q<{ e: number }>(db, 'SELECT cal_workdays_between($1::date, cal_today()) AS e', [start]))[0]!.e);

describe('D40: the three fixed bounds', () => {
  it('seeds 11-23, 22-38 and 38-62 and lists them with an ETag; no B-5 bound exists', async () => {
    expect((await plain.api.call('get', '/settings/sla-e2e-bounds')).status).toBe(403);
    const res = await admin.api.call('get', '/settings/sla-e2e-bounds');
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(`"${res.body.version}"`);
    expect(res.body.items.map((i: Record<string, unknown>) => ({ sla_code: i.sla_code, min_working_days: i.min_working_days, max_working_days: i.max_working_days }))).toEqual(SEED);
    expect(await q(db, `SELECT 1 FROM sla_e2e_bounds WHERE sla_code NOT IN ('E2E-B1', 'E2E-B2', 'E2E-B3')`)).toHaveLength(0);
  });

  it('saves the three together with step-up, reason and If-Match, refuses bad input, audits the change', async () => {
    const res = await admin.api.call('get', '/settings/sla-e2e-bounds');
    const etag = String(res.headers.etag);
    const items = SEED.map((b) => (b.sla_code === 'E2E-B1' ? { ...b, min_working_days: 12 } : b));
    expect((await admin.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items })).status).toBe(428);
    expect((await noStep.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items }, { 'If-Match': etag })).status).toBe(401);
    expect((await plain.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items }, { 'If-Match': etag })).status).toBe(403);
    const bad = await admin.api.call('put', '/settings/sla-e2e-bounds', {
      reason: REASON, items: [{ sla_code: 'E2E-B1', min_working_days: 30, max_working_days: 20 }, { sla_code: 'E2E-B1', min_working_days: 1, max_working_days: 2 }, { sla_code: 'E2E-B2', min_working_days: 1, max_working_days: 2 }],
    }, { 'If-Match': etag });
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e: { code: string }) => e.code)).toEqual(expect.arrayContaining(['min_exceeds_max', 'duplicate', 'incomplete']));
    const b5 = await admin.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items: [...SEED.slice(0, 2), { sla_code: 'E2E-B5', min_working_days: 1, max_working_days: 2 }] }, { 'If-Match': etag });
    expect(b5.status).toBe(422);
    const part = await admin.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items: items.slice(0, 2) }, { 'If-Match': etag });
    expect(part.status).toBe(422);
    const ok = await admin.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items }, { 'If-Match': etag });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(res.body.version + 1);
    expect(ok.body.items.find((i: { sla_code: string }) => i.sla_code === 'E2E-B1')).toMatchObject({ min_working_days: 12, max_working_days: 23 });
    expect((await admin.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items }, { 'If-Match': etag })).status).toBe(412);
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'sla_e2e_bounds_update' AND reason = $1`, [REASON])).toHaveLength(1);
    // put the seed back for the evaluator tests
    const back = await admin.api.call('put', '/settings/sla-e2e-bounds', { reason: REASON, items: SEED }, { 'If-Match': String(ok.headers.etag) });
    expect(back.status).toBe(200);
  });
});

describe('D40: the evaluation of a site', () => {
  it('picks B1 for adaption only, B2 for a rooftop tower and B3 for a ground tower; none for a tower without RT / GF', async () => {
    const a = await site(`scope_site_adaption = 'yes', scope_tower_erection = 'na'`);
    const rt = await site(`scope_tower_erection = 'yes', scope_site_adaption = 'na', rt_or_gf = 'RT'`);
    const gf = await site(`scope_tower_erection = 'yes', scope_site_adaption = 'na', rt_or_gf = 'GF'`);
    const none = await site(`scope_tower_erection = 'yes', scope_site_adaption = 'na', rt_or_gf = NULL`);
    expect(await e2e(a)).toMatchObject({ code: 'E2E-B1', applies: true, min_working_days: 11, max_working_days: 23, b5_bound_added: false });
    expect(await e2e(rt)).toMatchObject({ code: 'E2E-B2', min_working_days: 22, max_working_days: 38 });
    expect(await e2e(gf)).toMatchObject({ code: 'E2E-B3', min_working_days: 38, max_working_days: 62 });
    expect(await e2e(none)).toMatchObject({ code: null, applies: false, colour: 'none' });
    expect((await noSites.api.call('get', `/sites/${a.id}/sla-e2e`)).status).toBe(403);  // the door needs `sites` view in the site's region (contract 0.15.5080)
    expect((await plain.api.call('get', `/sites/${a.id}/sla-e2e`)).status).toBe(200);
  });

  it('starts at the PR date (B1) when outsourced, at the PO / WO date (B2) when internal, and ends at the CW PAC (B13)', async () => {
    const out = await site(`scope_tower_erection = 'yes', scope_site_adaption = 'na', rt_or_gf = 'RT'`, true);
    await allLocked(db, out);
    await approve(db, out, 'B1', await wd(db, -20));
    await approve(db, out, 'B2', await wd(db, -10));
    expect(await e2e(out)).toMatchObject({ start_source: 'pr_date', start_date: await wd(db, -20), complete: false, end_date: null, elapsed_wd: await openAge(await wd(db, -20)), code: 'E2E-B2' });
    await approve(db, out, 'B13', await wd(db, -2));
    expect(await e2e(out)).toMatchObject({ complete: true, end_date: await wd(db, -2), elapsed_wd: 18 });
    const inn = await site(`scope_tower_erection = 'yes', scope_site_adaption = 'na', rt_or_gf = 'GF'`, false);
    await allLocked(db, inn);
    await approve(db, inn, 'B1', await wd(db, -20));
    await approve(db, inn, 'B2', await wd(db, -10));
    expect(await e2e(inn)).toMatchObject({ start_source: 'po_wo_date', start_date: await wd(db, -10), elapsed_wd: await openAge(await wd(db, -10)), code: 'E2E-B3' });
  });

  it('gives a site with an analysis (B5 task) the same bound as one without', async () => {
    const withB5 = await site(`scope_tower_erection = 'yes', scope_site_adaption = 'na', rt_or_gf = 'RT'`);
    const without = await site(`scope_tower_erection = 'yes', scope_site_adaption = 'na', rt_or_gf = 'RT'`);
    await allLocked(db, withB5);
    await approve(db, withB5, 'B5', await wd(db, -3));
    const x = await e2e(withB5);
    const y = await e2e(without);
    expect(x).toMatchObject({ code: 'E2E-B2', min_working_days: 22, max_working_days: 38, b5_bound_added: false });
    expect([x.code, x.min_working_days, x.max_working_days]).toEqual([y.code, y.min_working_days, y.max_working_days]);
  });
});
