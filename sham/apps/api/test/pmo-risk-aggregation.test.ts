// PMO-05 (0.15.9905): live-DB integration test for the cross-project risk
// layer (migration 9794). Region 6, so it never collides with the other
// region-scoped tests. The register setup (matrix cells, risk records) is
// copied from risk-create-issues.test.ts.
//
// Expectations (the three risks below), read through the unique sites this
// suite creates: suites run in parallel on one database and the Risks
// register is global, so portfolio-wide totals also count other suites'
// risks and are asserted as lower bounds only. Site-scoped readings are
// exact: site A open_total 2, exposure 29 = 25 (5x5) + 4 (2x2), bands
// critical 1, low 1; site B open_total 1, exposure 4; the unrated risk has
// no site (unassigned), and the Closed risk is excluded by default.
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
const approved = async (recordId: string) => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(
    `UPDATE register_records SET is_current = true, state = 'approved', approved_at = now() WHERE id = $1`,
    [recordId],
  );
  await db.query(`SET session_replication_role = origin`);
};

async function createRiskRecord(fields: Record<string, unknown>) {
  const res = await a.api.call('post', recPath('risks'), { data: fields });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect(UUID.test(res.body.entity_id)).toBe(true);
  const entityId = res.body.entity_id as string;
  await approved(res.body.id as string);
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
  await db.query(`DELETE FROM public.pmo_risk_exposure_snapshots WHERE site_id IN ($1, $2)`, [siteA.id, siteB.id]);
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
    // Portfolio-wide: other suites share this database and the register is
    // global, so these totals are lower bounds, never exact counts.
    const res = await a.api.call('get', '/pmo/risks/aggregation?top=25');
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.portfolio.open_total).toBeGreaterThanOrEqual(3);
    expect(res.body.portfolio.total_exposure).toBeGreaterThanOrEqual(29);
    expect(res.body.portfolio.unassigned_total).toBeGreaterThanOrEqual(1);
    expect(res.body.portfolio.by_band.critical).toBeGreaterThanOrEqual(1);
    expect(res.body.portfolio.by_band.low).toBeGreaterThanOrEqual(1);
    expect(res.body.portfolio.by_band.unrated).toBeGreaterThanOrEqual(1);
    expect(res.body.pmo_type).toBe('controlling'); // seeded by 9629, read-only here
    const siteACode = res.body.sites.find((s: any) => s.site_code === siteA.code);
    expect(siteACode.open_total).toBe(2);
    expect(siteACode.total_exposure).toBe(29);
    const siteBCode = res.body.sites.find((s: any) => s.site_code === siteB.code);
    expect(siteBCode.open_total).toBe(1);
    expect(siteBCode.total_exposure).toBe(4);

    // Site-scoped: exact, because the sites are unique to this suite.
    const scoped = await a.api.call('get', `/pmo/risks/aggregation?site_id=${siteA.id}`);
    expect(scoped.status).toBe(200);
    expect(scoped.body.portfolio.open_total).toBe(2);
    expect(scoped.body.portfolio.total_exposure).toBe(29);
    expect(scoped.body.portfolio.by_band).toEqual({
      low: 1,
      medium: 0,
      high: 0,
      critical: 1,
      unrated: 0,
    });
    expect(scoped.body.top_risks[0].risk_id).toBe('PMO-RISK-HIGH');
    expect(scoped.body.top_risks[0].score).toBe(25);
    expect(scoped.body.top_risks[0].band).toBe('critical');
    expect(UUID.test(scoped.body.top_risks[0].record_id)).toBe(true);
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

    const agg = await a.api.call('get', `/pmo/risks/aggregation?site_id=${siteA.id}`);
    expect(agg.body.responses.open_total).toBe(1);
    expect(agg.body.responses.overdue_total).toBe(1);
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
    // Site-scoped capture: exact numbers (portfolio capture would also count
    // other suites' global risks on the shared test database).
    const first = await a.api.call('post', '/pmo/risks/exposure-snapshots', { scope: 'site', site_id: siteA.id });
    expect(first.status).toBe(201);
    expect(first.body.total_exposure).toBe(29);
    expect(first.body.open_total).toBe(2);

    const second = await a.api.call('post', '/pmo/risks/exposure-snapshots', { scope: 'site', site_id: siteA.id });
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);

    const portfolio = await a.api.call('post', '/pmo/risks/exposure-snapshots', { scope: 'portfolio' });
    expect(portfolio.status).toBe(201);
    expect(portfolio.body.total_exposure).toBeGreaterThanOrEqual(29);
    expect(portfolio.body.open_total).toBeGreaterThanOrEqual(3);

    // A snapshot captured for another region (and an all-regions one) must
    // never enter this caller's trend: only a captured scope the caller's
    // regions cover is a reading in scope.
    await db.query(
      `INSERT INTO public.pmo_risk_exposure_snapshots
         (snapshot_date, scope, site_id, risk_total, open_total, total_exposure, region_ids)
       VALUES (current_date, 'site', $1, 99, 99, 9999, ARRAY[999]),
              (current_date, 'site', $1, 98, 98, 8888, NULL)`,
      [siteA.id],
    );
    const captured = await db.query(
      `SELECT region_ids FROM public.pmo_risk_exposure_snapshots WHERE id = $1`, [first.body.id]);
    expect(captured.rows[0].region_ids).toEqual([REGION]);

    const trend = await a.api.call('get', `/pmo/risks/exposure-trend?site_id=${siteA.id}`);
    expect(trend.status).toBe(200);
    expect(trend.body.weeks).toBe(12);
    expect(trend.body.items).toHaveLength(12);
    for (const item of trend.body.items) {
      expect(new Date(item.week_start).getUTCDay()).toBe(1);
    }
    const current = trend.body.items[trend.body.items.length - 1];
    expect(current.exposure).toBe(29);
    expect(trend.body.live.total_exposure).toBe(29);

    const four = await a.api.call('get', `/pmo/risks/exposure-trend?site_id=${siteA.id}&weeks=4`);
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

    expect(typeof read.body.version).toBe('number');
    const save = await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 8 }, reason: 'PMO-05 test save', version: read.body.version });
    expect(save.status).toBe(200);
    expect(save.body.trend_weeks).toBe(8);
    expect(save.body.pmo_type).toBe('controlling');

    // No weeks parameter: the stored trend_weeks setting decides.
    const trend = await a.api.call('get', `/pmo/risks/exposure-trend?site_id=${siteA.id}`);
    expect(trend.status).toBe(200);
    expect(trend.body.weeks).toBe(8);
    expect(trend.body.items).toHaveLength(8);

    const stale = await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 9 }, reason: 'PMO-05 test stale save', version: read.body.version });
    expect(stale.status).toBe(412);

    const bad = await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 100 }, reason: 'PMO-05 test save', version: save.body.version });
    expect(bad.status).toBe(422);

    const noReason = await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 8 }, reason: 'x', version: save.body.version });
    expect(noReason.status).toBe(422);

    // Restore the default so later tests see it.
    await admin.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 12 }, reason: 'PMO-05 test restore', version: save.body.version });
  });

  it('refuses a non-admin with 403', async () => {
    const res = await a.api.call('put', '/pmo/risks/settings', { settings: { trend_weeks: 8 }, reason: 'PMO-05 test save', version: 0 });
    expect(res.status).toBe(403);
  });
});

describe('plc settings initiation (9924)', () => {
  it('PUT plc/settings with initiation succeeds and GET returns it', async () => {
    const before = await admin.api.call('get', '/pmo/risks/plc/settings');
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body.settings.initiation).toEqual(
      expect.objectContaining({ min_top_risks: expect.any(Number) }),
    );
    const original = before.body.settings;
    const initiation = {
      ...original.initiation,
      min_top_risks: original.initiation.min_top_risks === 5 ? 4 : 5,
    };
    let savedVersion: number | undefined;
    try {
      const save = await admin.api.call('put', '/pmo/risks/plc/settings', {
        settings: { ...original, initiation },
        reason: 'PLC initiation settings test',
        version: before.body.version,
      });
      expect(save.status, JSON.stringify(save.body)).toBe(200);
      expect(save.body.settings.initiation).toEqual(initiation);
      savedVersion = save.body.version;

      const after = await admin.api.call('get', '/pmo/risks/plc/settings');
      expect(after.status, JSON.stringify(after.body)).toBe(200);
      expect(after.body.settings.initiation).toEqual(initiation);
    } finally {
      if (savedVersion !== undefined) {
        const restore = await admin.api.call('put', '/pmo/risks/plc/settings', {
          settings: original,
          reason: 'PLC initiation settings test restore',
          version: savedVersion,
        });
        expect(restore.status, JSON.stringify(restore.body)).toBe(200);
        expect(restore.body.settings.initiation).toEqual(original.initiation);
      }
    }
  });

  it('a panel save with only the nine switches keeps custom initiation', async () => {
    const before = await admin.api.call('get', '/pmo/risks/plc/settings');
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    const original = before.body.settings;
    const custom = {
      ...original.initiation,
      min_top_risks: original.initiation.min_top_risks === 7 ? 6 : 7,
      review_cadence_days: original.initiation.review_cadence_days === 30 ? 21 : 30,
    };
    let version: number | undefined;
    try {
      const save = await admin.api.call('put', '/pmo/risks/plc/settings', {
        settings: { ...original, initiation: custom },
        reason: 'PLC initiation custom settings test',
        version: before.body.version,
      });
      expect(save.status, JSON.stringify(save.body)).toBe(200);
      expect(save.body.settings.initiation).toEqual(custom);
      version = save.body.version;

      // Exactly what PlcRiskPanel sends: the nine switches, no
      // initiation key. One switch flips so the save is a real change.
      const switches = { ...save.body.settings };
      delete switches.initiation;
      const panelSave = await admin.api.call('put', '/pmo/risks/plc/settings', {
        settings: { ...switches, export_enabled: !switches.export_enabled },
        reason: 'PLC panel save keeps initiation test',
        version,
      });
      expect(panelSave.status, JSON.stringify(panelSave.body)).toBe(200);
      expect(panelSave.body.settings.initiation).toEqual(custom);
      expect(panelSave.body.settings.export_enabled).toBe(!switches.export_enabled);
      version = panelSave.body.version;

      const after = await admin.api.call('get', '/pmo/risks/plc/settings');
      expect(after.status, JSON.stringify(after.body)).toBe(200);
      expect(after.body.settings.initiation).toEqual(custom);
    } finally {
      if (version !== undefined) {
        const restore = await admin.api.call('put', '/pmo/risks/plc/settings', {
          settings: original,
          reason: 'PLC panel save keeps initiation test restore',
          version,
        });
        expect(restore.status, JSON.stringify(restore.body)).toBe(200);
        expect(restore.body.settings.initiation).toEqual(original.initiation);
      }
    }
  });
});
