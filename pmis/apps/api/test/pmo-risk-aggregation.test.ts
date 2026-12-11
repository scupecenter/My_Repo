// PMO-05 (0.15.9905): live-DB integration test for the cross-project risk
// layer (migration 9794). Region 6, so it never collides with the other
// region-scoped tests. The register setup (matrix cells, risk records) is
// copied from risk-create-issues.test.ts.
//
// Expectations (the three risks below):
//   open_total 3, exposure 29 = 25 (5x5) + 4 (2x2), bands critical 1, low 1,
//   unrated 1 (no probability/impact), unassigned 1 (no site), one Closed
//   risk excluded from the exposure by default.
//
// The aggregation only counts current risks (pmo_risk_visible: is_current
// and state <> 'voided'), so every risk is approved after creation — the
// direct-SQL approval below is the risk-create-issues.test.ts pattern
// ("only an approved (current) risk ...", the approval chain itself is
// covered by the register tests).

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, recPath } from './reg-helpers';
import { actor, makeSite, plainAdmin, type Actor, type Site } from './wf-helpers';

let app: NestExpressApplication;
let db: PgClient;
let a: Actor;
let admin: Actor;
let noRegion: Actor;
let readOnly: Actor;

let siteA: Site;
let siteB: Site;
let riskHigh: string;
let riskLow: string;
let riskUnrated: string;
let riskClosed: string;

const REGION = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// only an approved (current) risk is visible to the aggregation: the approval
// chain is covered by the register tests, here the row is put in its approved state
const approved = async (entityId: string) => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(
    `UPDATE register_records SET is_current = true, state = 'approved', approved_at = now() WHERE entity_id = $1 AND register_key = 'risks'`,
    [entityId],
  );
  await db.query(`SET session_replication_role = origin`);
};

async function createRiskRecord(fields: Record<string, unknown>) {
  const res = await a.api.call('post', recPath('risks'), { data: fields, region_id: REGION });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect(UUID.test(res.body.entity_id)).toBe(true);
  const entityId = res.body.entity_id as string;
  await approved(entityId);
  return entityId;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();

  // The actor: risks view/create/edit in region 6.
  a = await actor(app, db, { level: 'entry', grants: [...G('risks', 'view', 'create', 'edit')], regions: [REGION], modules: null });
  // Risks is a global register: its entry cell is the global one
  await db.query(`DELETE FROM matrix_cells WHERE register_key = 'risks' AND level = 1 AND is_global`);
  const cell = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('risks', 1, 'any_one', NULL, true, now()) RETURNING id`);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [cell.rows[0].id, a.user.id]);

  // An admin for the settings door.
  admin = await plainAdmin(app, db);

  // A caller with no risks regions at all.
  noRegion = await actor(app, db, { grants: G('dashboard', 'view'), regions: [REGION], modules: null });

  // A caller with risks view only (no edit).
  readOnly = await actor(app, db, { grants: G('risks', 'view'), regions: [REGION], modules: null });

  // Two sites in region 6.
  siteA = await makeSite(db, REGION, { prefix: 'PMO-RISK' });
  siteB = await makeSite(db, REGION, { prefix: 'PMO-RISK' });

  // The risks. Affected sites go in affected_site_list; the record's own
  // site is the fallback attribution.
  riskHigh = await createRiskRecord({
    risk_id: 'PMO-RISK-HIGH',
    risk_statement: 'A critical cross-project risk',
    probability: 5,
    impact: 5,
    status: 'Open',
    affected_site_list: [siteA.id],
  });
  riskLow = await createRiskRecord({
    risk_id: 'PMO-RISK-LOW',
    risk_statement: 'A low cross-project risk',
    probability: 2,
    impact: 2,
    status: 'Open',
    affected_site_list: [siteA.id, siteB.id],
  });
  riskUnrated = await createRiskRecord({
    risk_id: 'PMO-RISK-UNRATED',
    risk_statement: 'A risk with no rating yet',
    status: 'Open',
  });
  riskClosed = await createRiskRecord({
    risk_id: 'PMO-RISK-CLOSED',
    risk_statement: 'A closed risk, excluded by default',
    probability: 4,
    impact: 4,
    status: 'Open',
    affected_site_list: [siteB.id],
  });
  // Close it directly: the register save may not accept Closed as a status.
  await db.query(
    `UPDATE public.register_records SET data = jsonb_set(data, '{status}', '"Closed"')
     WHERE entity_id = $1 AND register_key = 'risks'`,
    [riskClosed],
  );
});

afterAll(async () => {
  await db.query(
    `DELETE FROM public.pmo_risk_responses WHERE risk_entity_id IN ($1, $2, $3, $4)`,
    [riskHigh, riskLow, riskUnrated, riskClosed],
  );
  await db.query(`DELETE FROM public.pmo_risk_exposure_snapshots WHERE snapshot_date = CURRENT_DATE`);
  await db.query(
    `DELETE FROM public.register_records WHERE entity_id IN ($1, $2, $3, $4)`,
    [riskHigh, riskLow, riskUnrated, riskClosed],
  );
  await db.query(`DELETE FROM public.sites WHERE id IN ($1, $2)`, [siteA.id, siteB.id]);
  await db.end();
  await app.close();
});

describe('GET /pmo/risks/aggregation', () => {
  it('rolls the risks up: totals, bands, unassigned, per-site rows, top risks', async () => {
    const res = await a.api.call('get', '/pmo/risks/aggregation');
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.portfolio.open_total).toBe(3);
    expect(res.body.portfolio.total_exposure).toBe(29);
    expect(res.body.portfolio.unassigned_total).toBe(1);
    expect(res.body.portfolio.by_band).toEqual({
      low: 1,
      medium: 0,
      high: 0,
      critical: 1,
      unrated: 1,
    });
    expect(res.body.pmo_type).toBe('controlling');
    const siteACode = res.body.sites.find((s: any) => s.site_code === siteA.code);
    expect(siteACode.open_total).toBe(2);
    expect(siteACode.total_exposure).toBe(29);
    const siteBCode = res.body.sites.find((s: any) => s.site_code === siteB.code);
    expect(siteBCode.open_total).toBe(1);
    expect(siteBCode.total_exposure).toBe(4);
    expect(res.body.top_risks[0].risk_id).toBe('PMO-RISK-HIGH');
    expect(res.body.top_risks[0].score).toBe(25);
    expect(res.body.top_risks[0].band).toBe('critical');
    expect(UUID.test(res.body.top_risks[0].record_id)).toBe(true);
  });

  it('narrows by site', async () => {
    const res = await a.api.call('get', `/pmo/risks/aggregation?site_id=${siteB.id}`);
    expect(res.status).toBe(200);
    expect(res.body.portfolio.open_total).toBe(1);
    expect(res.body.portfolio.total_exposure).toBe(4);
    expect(res.body.sites).toHaveLength(1);
  });

  it('rejects a bad uuid with 422', async () => {
    const res = await a.api.call('get', '/pmo/risks/aggregation?site_id=not-a-uuid');
    expect(res.status).toBe(422);
  });

  it('answers available: false for a caller with no risks regions', async () => {
    const res = await noRegion.api.call('get', '/pmo/risks/aggregation');
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
  });
});

describe('responses', () => {
  let responseId: string;

  it('creates a response and lists it', async () => {
    const res = await a.api.call('post', `/pmo/risks/${riskHigh}/responses`, {
      strategy: 'mitigate',
      owner: 'Risk Owner',
      due_date: '2026-12-01',
      notes: 'First response',
      site_id: siteA.id,
    });
    expect(res.status).toBe(201);
    expect(UUID.test(res.body.id)).toBe(true);
    responseId = res.body.id;

    const list = await a.api.call('get', `/pmo/risks/${riskHigh}/responses`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].strategy).toBe('mitigate');
    expect(list.body.items[0].status).toBe('planned');
    expect(list.body.items[0].overdue).toBe(true);
    expect(list.body.items[0].site_code).toBe(siteA.code);
    expect(list.body.items[0].row_version).toBe(1);
  });

  it('updates the status, sets completed_at on done, refuses a stale row_version', async () => {
    const ok = await a.api.call('patch', `/pmo/risk-responses/${responseId}`, { status: 'done', row_version: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('done');
    expect(ok.body.completed_at).not.toBeNull();
    expect(ok.body.row_version).toBe(2);

    const stale = await a.api.call('patch', `/pmo/risk-responses/${responseId}`, { status: 'planned', row_version: 1 });
    expect(stale.status).toBe(412);
  });

  it('refuses a bad strategy with 422 and a no-edit caller with 403', async () => {
    const bad = await a.api.call('post', `/pmo/risks/${riskHigh}/responses`, { strategy: 'ignore' });
    expect(bad.status).toBe(422);

    const denied = await readOnly.api.call('post', `/pmo/risks/${riskHigh}/responses`, { strategy: 'mitigate' });
    expect(denied.status).toBe(403);
  });
});

describe('snapshots and trend', () => {
  it('captures today twice and refreshes the same row; the trend has 12 Monday rows', async () => {
    const first = await a.api.call('post', '/pmo/risks/exposure-snapshots', { scope: 'portfolio' });
    expect(first.status).toBe(201);
    expect(first.body.total_exposure).toBe(29);
    expect(first.body.open_total).toBe(3);

    const second = await a.api.call('post', '/pmo/risks/exposure-snapshots', { scope: 'portfolio' });
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);

    const trend = await a.api.call('get', '/pmo/risks/exposure-trend');
    expect(trend.status).toBe(200);
    expect(trend.body.weeks).toBe(12);
    expect(trend.body.items).toHaveLength(12);
    for (const item of trend.body.items) {
      expect(new Date(item.week_start).getUTCDay()).toBe(1);
    }
    const current = trend.body.items[trend.body.items.length - 1];
    expect(current.exposure).toBe(29);
    expect(trend.body.live.total_exposure).toBe(29);

    const four = await a.api.call('get', '/pmo/risks/exposure-trend?weeks=4');
    expect(four.body.items).toHaveLength(4);

    const bad = await a.api.call('get', '/pmo/risks/exposure-trend?weeks=3');
    expect(bad.status).toBe(422);
  });

  it('refuses a site capture without a site', async () => {
    const res = await a.api.call('post', '/pmo/risks/exposure-snapshots', { scope: 'site' });
    expect(res.status).toBe(422);
  });
});

describe('settings', () => {
  it('reads the defaults, saves a value, refuses a bad value and a missing reason', async () => {
    const read = await admin.api.call('get', '/pmo/risks/settings');
    expect(read.status).toBe(200);
    expect(read.body.pmo_type).toBe('controlling');
    expect(read.body.trend_weeks).toBe(12);

    const save = await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 8 }, reason: 'PMO-05 test save' });
    expect(save.status).toBe(200);
    expect(save.body.trend_weeks).toBe(8);
    expect(save.body.pmo_type).toBe('controlling');

    const bad = await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 100 }, reason: 'PMO-05 test save' });
    expect(bad.status).toBe(422);

    const noReason = await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 8 }, reason: 'x' });
    expect(noReason.status).toBe(422);

    // Restore the default so later tests see it.
    await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 12 }, reason: 'PMO-05 test restore' });
  });

  it('refuses a non-admin with 403', async () => {
    const res = await a.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 8 }, reason: 'PMO-05 test save' });
    expect(res.status).toBe(403);
  });
});
