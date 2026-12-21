import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { ScheduledReportsService } from '../src/pmo-reports/scheduled-reports.service';
import { actor, makeSite, plainAdmin } from './wf-helpers';

/** Contract 0.15.9649 (migration 9649): the PMO metrics dictionary, the portfolio aggregation, the PMO BI datasets (served by the one OData door of the BI carrier) and the scheduled reports. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

type Metric = { key: string; kind: string; formula: string; inputs: { name: string; source: string }[] };
type Dict = { items: Metric[]; version: number };
type Item = { id: string; name: string; due: boolean; next_due_at: string; last_run_id: string | null; last_error: string | null };
type Run = { id: string; schedule_id: string | null; status: string; result: { portfolio: Record<string, unknown>; metrics: unknown[] } | null; error: string | null };

const dictVersion = async (api: any): Promise<number> =>
  (await api.call('get', '/pmo-reports/metrics')).body.version;

const activeBody = (reason: string, title_en = 'Active sites') => ({
  title_en, title_ar: 'المواقع النشطة',
  definition_en: 'Sites in scope that are active and not cancelled.', definition_ar: 'المواقع ضمن النطاق النشطة وغير الملغاة.',
  kind: 'direct', formula: "count(sites where is_active and overall_status <> 'cancelled')",
  inputs: [{ name: 'sites', source: 'sites' }], source: 'sites', drill: 'sites', unit: 'sites', active: true, reason,
});

describe('PMO metrics dictionary', () => {
  it('seeds 8 metrics, a direct count matches its drill-down, and a weighted indicator shows its formula, inputs and coverage', async () => {
    const a = await plainAdmin(app, db);
    const site = await makeSite(db, 5);
    // the value, the drill-down and the portfolio count the shared test database: scope them to the one site
    // this test creates, through the dashboard filter set the reads already apply (site_code is a dashboard field)
    const onlySite = `?filter=${encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: 'site_code', operator: 'is', value: site.code }] }))}`;
    const dict = await a.api.call('get', '/pmo-reports/metrics');
    expect(dict.status).toBe(200);
    expect((dict.body as Dict).items).toHaveLength(8);
    const value = await a.api.call('get', `/pmo-reports/metrics/sites_active/value${onlySite}`);
    expect(value.status).toBe(200);
    expect(value.body.value).toBe(1);
    const drill = await a.api.call('get', `/pmo-reports/metrics/sites_active/drill${onlySite}`);
    expect(drill.status).toBe(200);
    expect(drill.body.count).toBe(value.body.value);
    expect((drill.body.rows as { site_code: string }[])).toHaveLength(1);
    expect((drill.body.rows as { site_code: string }[])[0]?.site_code).toBe(site.code);
    const weighted = await a.api.call('get', '/pmo-reports/metrics/portfolio_progress/value');
    expect(weighted.status).toBe(200);
    expect(weighted.body.kind).toBe('weighted');
    expect(weighted.body.value_source).toBe('live_compute');
    expect(weighted.body.status).toBe(weighted.body.value === null ? 'unavailable' : 'available');
    expect(weighted.body.formula).toBeTruthy();
    expect((weighted.body.inputs as unknown[]).length).toBeGreaterThan(0);
    expect(weighted.body.coverage_ratio).toBeGreaterThanOrEqual(0);
    expect(weighted.body.coverage_ratio).toBeLessThanOrEqual(1);
    const portfolio = await a.api.call('get', `/pmo-reports/portfolio${onlySite}`);
    expect(portfolio.status).toBe(200);
    expect(portfolio.body.site_count).toBe(1);
    expect(portfolio.body.measured_count).toBe(0);
    expect(portfolio.body.coverage_ratio).toBe(0);
    expect((await a.api.call('get', '/pmo-reports/metrics/no_such/value')).status).toBe(404);
    // G-S9: the weighted value recomputes from its inputs over the drill-down rows, and the
    // dictionary holds one definition per key (a re-save replaces, never duplicates)
    const wDrill = await a.api.call('get', '/pmo-reports/metrics/portfolio_progress/drill?limit=500');
    expect(wDrill.status).toBe(200);
    expect(wDrill.body.count).toBe(weighted.body.drill_count);
    if ((wDrill.body.rows as unknown[]).length === wDrill.body.count && wDrill.body.count > 0) {
      const rows = wDrill.body.rows as { progress_pct: number }[];
      const mean = rows.reduce((sum, r) => sum + r.progress_pct, 0) / rows.length;
      expect(Math.abs(mean - weighted.body.value)).toBeLessThan(0.01);
      expect(Math.abs(weighted.body.numerator / weighted.body.denominator - weighted.body.value)).toBeLessThan(0.01);
    }
  });

  it('the admin doors refuse a bad body and a no-op save, and audit the change', async () => {
    const a = await plainAdmin(app, db);
    const v = await dictVersion(a.api);
    expect((await a.api.call('put', '/pmo-reports/metrics/sites_active', { ...activeBody('A reason'), kind: 'nope' }, { 'If-Match': `"${v}"` })).status).toBe(422);
    const changed = await a.api.call('put', '/pmo-reports/metrics/sites_active', activeBody('A clearer title', 'Active sites (PMO)'), { 'If-Match': `"${v}"` });
    expect(changed.status).toBe(200);
    const v2 = await dictVersion(a.api);
    expect((await a.api.call('put', '/pmo-reports/metrics/sites_active', activeBody('The same again', 'Active sites (PMO)'), { 'If-Match': `"${v2}"` })).status).toBe(409);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'pmo_metric_save' AND entity_id = 'sites_active'`);
    expect(audit.rows[0].n).toBeGreaterThan(0);
    // back to the seeded title, so the dictionary stays as seeded for the other tests
    const v3 = await dictVersion(a.api);
    expect((await a.api.call('put', '/pmo-reports/metrics/sites_active', activeBody('Back to the seeded title'), { 'If-Match': `"${v3}"` })).status).toBe(200);
  });

  it('a metric used by a schedule cannot be deleted', async () => {
    const a = await plainAdmin(app, db);
    const made = await a.api.call('put', '/pmo-reports/schedules', { name: 'Uses active', cadence: 'daily', spec: { metrics: ['sites_active'] } });
    expect(made.status).toBe(200);
    const id = (made.body.items as Item[]).find((i) => i.name === 'Uses active')?.id as string;
    const v = await dictVersion(a.api);
    expect((await a.api.call('delete', `/pmo-reports/metrics/sites_active?reason=${encodeURIComponent('Remove the metric')}`, undefined, { 'If-Match': `"${v}"` })).status).toBe(409);
    expect((await a.api.call('delete', `/pmo-reports/schedules/${id}`)).status).toBe(200);
  });

  it('the settings switch needs a reason of 3 characters, and a no-op save is refused', async () => {
    const a = await plainAdmin(app, db);
    const got = await a.api.call('get', '/pmo-reports/settings');
    expect(got.status).toBe(200);
    expect(got.body.unattended).toBe(false);
    expect((await a.api.call('put', '/pmo-reports/settings', { unattended: true, default_window_days: 30, max_rows: 100, reason: 'x' })).status).toBe(422);
    const on = await a.api.call('put', '/pmo-reports/settings', { unattended: true, default_window_days: 30, max_rows: 100, reason: 'Nightly PMO reports' }, { 'If-Match': `"${got.body.version}"` });
    expect(on.status).toBe(200);
    expect(on.body.unattended).toBe(true);
    expect((await a.api.call('put', '/pmo-reports/settings', { unattended: true, default_window_days: 30, max_rows: 100, reason: 'Again, no change' }, { 'If-Match': `"${on.body.version}"` })).status).toBe(409);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'pmo_reports_update'`)).rows[0].n).toBeGreaterThan(0);
    const off = await a.api.call('get', '/pmo-reports/settings');
    await a.api.call('put', '/pmo-reports/settings', { unattended: false, default_window_days: 30, max_rows: 100, reason: 'Back to off' }, { 'If-Match': `"${off.body.version}"` });
  });
});

describe('scheduled PMO reports', () => {
  it('saves, lists only the owner\'s own, refuses bad input and another person cannot change it', async () => {
    const a = await plainAdmin(app, db);
    const b = await plainAdmin(app, db);
    const put = (api: typeof a.api, body: unknown) => api.call('put', '/pmo-reports/schedules', body);
    expect((await put(a.api, { name: '', cadence: 'daily' })).status).toBe(422);
    expect((await put(a.api, { name: 'x', cadence: 'hourly' })).status).toBe(422);
    expect((await put(a.api, { name: 'x', cadence: 'daily', spec: { metrics: ['no_such_metric'] } })).status).toBe(422);
    expect((await put(a.api, { name: 'x', cadence: 'daily', spec: { regions: [1, 2] } })).status).toBe(422);
    expect((await put(a.api, { name: 'x', cadence: 'daily', spec: { report_key: 'other' } })).status).toBe(422);
    // recipients are restricted to report readers: an unknown user is refused, a reader is accepted
    expect((await put(a.api, { name: 'x', cadence: 'daily', spec: { recipients: ['00000000-0000-4000-8000-000000000000'] } })).status).toBe(422);
    const withReader = await put(a.api, { name: 'For a reader', cadence: 'daily', spec: { recipients: [b.user.id] } });
    expect(withReader.status).toBe(200);
    const readerItem = (withReader.body.items as (Item & { spec: { recipients?: string[] } })[]).find((i) => i.name === 'For a reader');
    expect(readerItem?.spec.recipients).toEqual([b.user.id]);
    expect((await a.api.call('delete', `/pmo-reports/schedules/${readerItem?.id}`)).status).toBe(200);
    const ok = await put(a.api, { name: 'Daily portfolio', cadence: 'daily', spec: { report_key: 'portfolio', metrics: ['sites_active', 'portfolio_progress'] } });
    expect(ok.status).toBe(200);
    const item = (ok.body.items as Item[]).find((i) => i.name === 'Daily portfolio') as Item;
    expect(item.due).toBe(false);
    expect(new Date(item.next_due_at).getTime()).toBeGreaterThan(Date.now());
    expect(((await b.api.call('get', '/pmo-reports/schedules')).body.items as Item[]).some((i) => i.id === item.id)).toBe(false);
    expect((await put(b.api, { id: item.id, name: 'hijack', cadence: 'daily' })).status).toBe(404);
    expect((await b.api.call('delete', `/pmo-reports/schedules/${item.id}`)).status).toBe(404);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'pmo_report_schedule_save' AND entity_id = $1`, [item.id]);
    expect(audit.rows[0].n).toBe(1);
    expect((await a.api.call('delete', `/pmo-reports/schedules/${item.id}`)).status).toBe(200);
  });

  it('a due schedule runs when its owner opens the schedules, once, and a run-now records a succeeded run', async () => {
    const a = await plainAdmin(app, db);
    const made = await a.api.call('put', '/pmo-reports/schedules', { name: 'Daily run', cadence: 'daily', spec: { metrics: ['sites_active'] } });
    const id = (made.body.items as Item[])[0]?.id as string;
    // pretend the schedule was created three days ago, so a day has passed
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{items}', (SELECT jsonb_agg(CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('created_at', (now() - interval '3 days')::text) ELSE x END) FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'pmo.report_schedules'`, [id]);
    const after = ((await a.api.call('get', '/pmo-reports/schedules')).body.items as Item[]).find((i) => i.id === id) as Item;
    expect(after.due).toBe(false);
    expect(after.last_error ?? null).toBeNull();
    expect(after.last_run_id).not.toBeNull();
    const runs = ((await a.api.call('get', '/pmo-reports/runs')).body.items as Run[]).filter((r) => r.schedule_id === id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('succeeded');
    expect(runs[0]?.result?.portfolio).toBeTruthy();
    expect(runs[0]?.result?.metrics).toHaveLength(1);
    const first = await a.api.call('post', `/pmo-reports/schedules/${id}/run`);
    expect(first.status).toBe(200);
    expect((first.body as Run).status).toBe('succeeded');
    expect(((first.body as Run).result?.metrics ?? [])).toHaveLength(1);
    const second = await a.api.call('post', `/pmo-reports/schedules/${id}/run`);
    expect(second.status).toBe(200);
    expect((second.body as Run).id).not.toBe((first.body as Run).id);
    expect((await a.api.call('get', `/pmo-reports/runs/${(second.body as Run).id}`)).status).toBe(200);
    expect((await a.api.call('delete', `/pmo-reports/schedules/${id}`)).status).toBe(200);
  });

  it('an unattended schedule runs without its owner only while the switch is ON, and runs once', async () => {
    const a = await plainAdmin(app, db);
    const svc = app.get(ScheduledReportsService);
    await db.query(`UPDATE settings SET value = '{"unattended": false, "default_window_days": 30, "max_rows": 100}'::jsonb WHERE key = 'pmo.reports'`);
    const made = await a.api.call('put', '/pmo-reports/schedules', { name: 'Nightly portfolio', cadence: 'daily', spec: { metrics: ['sites_active'] }, unattended: true });
    expect(made.status).toBe(200);
    const id = (made.body.items as Item[]).find((i) => i.name === 'Nightly portfolio')?.id as string;
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{items}', (SELECT jsonb_agg(CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('created_at', (now() - interval '3 days')::text) ELSE x END) FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'pmo.report_schedules'`, [id]);
    await svc.runUnattended();
    // switch OFF: nothing started (the runs list, not the schedules list, is checked here — opening the schedules would run it)
    expect(((await a.api.call('get', '/pmo-reports/runs')).body.items as Run[]).filter((r) => r.schedule_id === id)).toHaveLength(0);
    await db.query(`UPDATE settings SET value = '{"unattended": true, "default_window_days": 30, "max_rows": 100}'::jsonb WHERE key = 'pmo.reports'`);
    expect(await svc.runUnattended()).toBeGreaterThanOrEqual(1);
    const after = ((await a.api.call('get', '/pmo-reports/schedules')).body.items as Item[]).find((i) => i.id === id) as Item;
    expect(after.last_run_id).not.toBeNull();
    expect(after.due).toBe(false);
    const runs = ((await a.api.call('get', '/pmo-reports/runs')).body.items as Run[]).filter((r) => r.schedule_id === id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('succeeded');
    await svc.runUnattended();                                                                    // not due any more: nothing more starts
    expect((((await a.api.call('get', '/pmo-reports/runs')).body.items as Run[]).filter((r) => r.schedule_id === id))).toHaveLength(1);
    await db.query(`UPDATE settings SET value = '{"unattended": false, "default_window_days": 30, "max_rows": 100}'::jsonb WHERE key = 'pmo.reports'`);
    expect((await a.api.call('delete', `/pmo-reports/schedules/${id}`)).status).toBe(200);
  });
});

describe('PMO BI datasets (one OData door)', () => {
  it('lists the three PMO datasets through the BI feed; the OData endpoint itself is the single BI-carrier implementation, not a second controller here', async () => {
    const a = await plainAdmin(app, db);
    await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'integrations.bi_feed'`,
      [JSON.stringify({ enabled: true, row_cap: 1000, owner_ids: [a.user.id] })]);
    const sets = await a.api.call('get', '/bi/datasets');
    expect(sets.status).toBe(200);
    const keys = (sets.body.datasets as { key: string }[]).map((d) => d.key);
    expect(keys).toContain('pmo_metrics');
    expect(keys).toContain('pmo_portfolio');
    expect(keys).toContain('pmo_report_runs');
    const rows = await a.api.call('get', '/bi/datasets/pmo_metrics?page=1&page_size=2');
    expect(rows.status).toBe(200);
    await db.query(`UPDATE settings SET value = '{"enabled": false, "row_cap": 1000, "owner_ids": []}'::jsonb WHERE key = 'integrations.bi_feed'`);
  });
});

describe('full settings + metric integrity', () => {
  it('refuses an active metric without a computation and duplicate inputs; settings carry every switch', async () => {
    const a = await plainAdmin(app, db);
    const v = await dictVersion(a.api);
    const bad = { ...activeBody('New metric'), inputs: [{ name: 'sites', source: 'sites' }, { name: 'sites', source: 'sites' }] };
    expect((await a.api.call('put', '/pmo-reports/metrics/sites_active', bad, { 'If-Match': `"${v}"` })).status).toBe(422);
    const v2 = await dictVersion(a.api);
    expect((await a.api.call('put', '/pmo-reports/metrics/brand_new_metric', activeBody('New metric'), { 'If-Match': `"${v2}"` })).status).toBe(422);
    const got = await a.api.call('get', '/pmo-reports/settings');
    expect(got.body.enabled).toBe(true);
    expect(got.body.drill_limit).toBe(100);
    expect(got.body.run_retention_days).toBe(365);
    expect(got.body.notify_on_failure).toBe(true);
  });
});

describe('unified value door + admin dictionary', () => {
  it('a derived stored-value metric saves active, reads unavailable (null, named source) and deletes; the dictionary names its source', async () => {
    const a = await plainAdmin(app, db);
    const dict = await a.api.call('get', '/pmo-reports/metrics');
    expect(dict.body.value_door).toBe('pmo_metric_value_unified');
    expect(['dictionary_tables', 'setting']).toContain(dict.body.source);
    expect(Array.isArray(dict.body.stored_items)).toBe(true);
    const v = await dictVersion(a.api);
    const body = {
      title_en: 'Stored probe', title_ar: 'مقياس مخزن', definition_en: 'A stored-value probe.',
      definition_ar: 'مقياس قيمة مخزنة.', kind: 'derived', formula: 'recorded by a contributor',
      inputs: [{ name: 'probe', source: 'dictionary' }], source: 'dictionary', drill: 'values',
      unit: 'score', active: true, reason: 'Stored-value probe',
    };
    expect((await a.api.call('put', '/pmo-reports/metrics/stored_probe', body, { 'If-Match': `"${v}"` })).status).toBe(200);
    const value = await a.api.call('get', '/pmo-reports/metrics/stored_probe/value');
    expect(value.status).toBe(200);
    expect(value.body.value_source).toBe('stored');
    expect(value.body.value).toBeNull();
    expect(value.body.status).toBe('unavailable');
    expect(value.body.unavailable_reason).toBeTruthy();
    const v2 = await dictVersion(a.api);
    expect((await a.api.call('delete', `/pmo-reports/metrics/stored_probe?reason=${encodeURIComponent('Remove probe')}`, undefined, { 'If-Match': `"${v2}"` })).status).toBe(200);
    expect((await a.api.call('get', '/pmo-reports/metrics/stored_probe/value')).status).toBe(404);
  });

  it('a scheduled run records the default_window_days window when the schedule names none', async () => {
    const a = await plainAdmin(app, db);
    const made = await a.api.call('put', '/pmo-reports/schedules', { name: 'Window probe', cadence: 'daily', spec: { metrics: ['sites_active'] } });
    const id = (made.body.items as Item[]).find((i) => i.name === 'Window probe')?.id as string;
    const run = await a.api.call('post', `/pmo-reports/schedules/${id}/run`);
    expect(run.status).toBe(200);
    const window = (run.body as Run & { result: { window?: { from: string; to: string; days: number; source: string } } }).result?.window;
    expect(window?.source).toBe('default_window_days');
    expect(window?.days).toBeGreaterThanOrEqual(1);
    const span = (new Date(window?.to as string).getTime() - new Date(window?.from as string).getTime()) / 86_400_000 + 1;
    expect(span).toBe(window?.days);
    expect((run.body as Run).result?.metrics).toHaveLength(1);
    await a.api.call('delete', `/pmo-reports/schedules/${id}`);
  });
});

describe('switches, scope, retention and concurrency (audit fixes)', () => {
  const FULL = {
    enabled: true, odata_enabled: true, scheduled_enabled: true, unattended: false,
    default_window_days: 30, max_rows: 100, drill_limit: 100, max_schedules_per_owner: 20,
    run_retention_days: 365, notify_on_run: false, notify_on_failure: true,
  };
  const setReports = async (over: Record<string, unknown>): Promise<void> => {
    await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'pmo.reports'`, [JSON.stringify({ ...FULL, ...over })]);
  };

  it('enabled off stops portfolio, drill, value, schedule save and run; scheduled_enabled off stops save and run only', async () => {
    const a = await plainAdmin(app, db);
    const made = await a.api.call('put', '/pmo-reports/schedules', { name: 'Switch probe', cadence: 'daily', spec: { metrics: ['sites_active'] } });
    expect(made.status).toBe(200);
    const id = (made.body.items as Item[]).find((i) => i.name === 'Switch probe')?.id as string;
    try {
      await setReports({ enabled: false });
      expect((await a.api.call('get', '/pmo-reports/portfolio')).status).toBe(409);
      expect((await a.api.call('get', '/pmo-reports/metrics/sites_active/drill')).status).toBe(409);
      expect((await a.api.call('get', '/pmo-reports/metrics/sites_active/value')).status).toBe(409);
      expect((await a.api.call('put', '/pmo-reports/schedules', { name: 'While off', cadence: 'daily' })).status).toBe(409);
      expect((await a.api.call('post', `/pmo-reports/schedules/${id}/run`)).status).toBe(409);
      // due-on-open does not run while off, and opening the list still answers
      await db.query(`UPDATE settings SET value = jsonb_set(value, '{items}', (SELECT jsonb_agg(CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('created_at', (now() - interval '3 days')::text) ELSE x END) FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'pmo.report_schedules'`, [id]);
      const opened = await a.api.call('get', '/pmo-reports/schedules');
      expect(opened.status).toBe(200);
      expect(((opened.body.items as Item[]).find((i) => i.id === id))?.last_error ?? null).toBeNull();
      expect(((await a.api.call('get', '/pmo-reports/runs')).body.items as Run[]).filter((r) => r.schedule_id === id)).toHaveLength(0);

      await setReports({ scheduled_enabled: false });
      expect((await a.api.call('get', '/pmo-reports/portfolio')).status).toBe(200);
      expect((await a.api.call('put', '/pmo-reports/schedules', { name: 'While scheduled off', cadence: 'daily' })).status).toBe(409);
      expect((await a.api.call('post', `/pmo-reports/schedules/${id}/run`)).status).toBe(409);
    } finally {
      await setReports({});
      await a.api.call('delete', `/pmo-reports/schedules/${id}`);
    }
  });

  it('a user without the dashboard view right is refused, and a region-restricted user cannot reach another region', async () => {
    const noRight = await actor(app, db, { grants: [['sites', 'view']], regions: [5] });
    expect((await noRight.api.call('get', '/pmo-reports/metrics')).status).toBe(403);
    expect((await noRight.api.call('put', '/pmo-reports/schedules', { name: 'No right', cadence: 'daily' })).status).toBe(403);

    const restricted = await actor(app, db, { grants: [['dashboard', 'view'], ['sites', 'view']], regions: [5] });
    expect((await restricted.api.call('put', '/pmo-reports/schedules', { name: 'Other region', cadence: 'daily', spec: { regions: [6] } })).status).toBe(422);
    const own = await restricted.api.call('put', '/pmo-reports/schedules', { name: 'Own region', cadence: 'daily', spec: { regions: [5], metrics: ['sites_active'] } });
    expect(own.status).toBe(200);
    const ownId = (own.body.items as Item[]).find((i) => i.name === 'Own region')?.id as string;
    const site6 = await makeSite(db, 6);
    const onlySite6 = `?region_id=6&filter=${encodeURIComponent(JSON.stringify({ op: 'and', items: [{ field: 'site_code', operator: 'is', value: site6.code }] }))}`;
    const value = await restricted.api.call('get', `/pmo-reports/metrics/sites_active/value${onlySite6}`);
    expect(value.status).toBe(200);
    expect(value.body.value).toBe(0);
    await restricted.api.call('delete', `/pmo-reports/schedules/${ownId}`);
  });

  it('a schedule refuses an inactive metric, and a scheduled metric cannot be switched off', async () => {
    const a = await plainAdmin(app, db);
    const body = (active: boolean, reason: string) => ({
      title_en: 'Schedule probe', title_ar: 'مقياس جدول', definition_en: 'A schedule probe.',
      definition_ar: 'مقياس للجدول.', kind: 'derived', formula: 'recorded by a contributor',
      inputs: [{ name: 'probe', source: 'dictionary' }], source: 'dictionary', drill: 'values',
      unit: 'score', active, reason,
    });
    let v = await dictVersion(a.api);
    expect((await a.api.call('put', '/pmo-reports/metrics/sched_probe', body(true, 'Schedule probe'), { 'If-Match': `"${v}"` })).status).toBe(200);
    const made = await a.api.call('put', '/pmo-reports/schedules', { name: 'Probe schedule', cadence: 'daily', spec: { metrics: ['sched_probe'] } });
    expect(made.status).toBe(200);
    const id = (made.body.items as Item[]).find((i) => i.name === 'Probe schedule')?.id as string;
    v = await dictVersion(a.api);
    expect((await a.api.call('put', '/pmo-reports/metrics/sched_probe', body(false, 'Switch off'), { 'If-Match': `"${v}"` })).status).toBe(409);
    expect((await a.api.call('delete', `/pmo-reports/schedules/${id}`)).status).toBe(200);
    v = await dictVersion(a.api);
    expect((await a.api.call('put', '/pmo-reports/metrics/sched_probe', body(false, 'Switch off now'), { 'If-Match': `"${v}"` })).status).toBe(200);
    expect((await a.api.call('put', '/pmo-reports/schedules', { name: 'Inactive metric', cadence: 'daily', spec: { metrics: ['sched_probe'] } })).status).toBe(422);
    v = await dictVersion(a.api);
    await a.api.call('delete', `/pmo-reports/metrics/sched_probe?reason=${encodeURIComponent('Remove probe')}`, undefined, { 'If-Match': `"${v}"` });
  });

  it('the retention purge deletes old runs and keeps recent ones', async () => {
    const a = await plainAdmin(app, db);
    const svc = app.get(ScheduledReportsService);
    await setReports({});
    const oldKey = `purge-old-${Date.now()}`;
    const newKey = `purge-new-${Date.now()}`;
    await db.query(
      `INSERT INTO pmo_report_runs (owner_id, report_key, status, idempotency_key, started_at, finished_at)
       VALUES ($1, 'portfolio', 'succeeded', $2, now() - interval '400 days', now() - interval '400 days'),
              ($1, 'portfolio', 'succeeded', $3, now(), now())`,
      [a.user.id, oldKey, newKey],
    );
    await svc.purgeRuns();
    const left = await db.query(`SELECT idempotency_key FROM pmo_report_runs WHERE idempotency_key IN ($1, $2)`, [oldKey, newKey]);
    expect(left.rows.map((r: { idempotency_key: string }) => r.idempotency_key)).toEqual([newKey]);
    await db.query(`DELETE FROM pmo_report_runs WHERE idempotency_key = $1`, [newKey]);
  });

  it('two concurrent opens of a due schedule record exactly one run', async () => {
    const a = await plainAdmin(app, db);
    const made = await a.api.call('put', '/pmo-reports/schedules', { name: 'Concurrent probe', cadence: 'daily', spec: { metrics: ['sites_active'] } });
    const id = (made.body.items as Item[]).find((i) => i.name === 'Concurrent probe')?.id as string;
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{items}', (SELECT jsonb_agg(CASE WHEN x ->> 'id' = $1 THEN x || jsonb_build_object('created_at', (now() - interval '3 days')::text) ELSE x END) FROM jsonb_array_elements(value -> 'items') x)) WHERE key = 'pmo.report_schedules'`, [id]);
    const [one, two] = await Promise.all([a.api.call('get', '/pmo-reports/schedules'), a.api.call('get', '/pmo-reports/schedules')]);
    expect(one.status).toBe(200);
    expect(two.status).toBe(200);
    const runs = ((await a.api.call('get', '/pmo-reports/runs')).body.items as Run[]).filter((r) => r.schedule_id === id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('succeeded');
    const item = ((await a.api.call('get', '/pmo-reports/schedules')).body.items as Item[]).find((i) => i.id === id);
    expect(item?.last_error ?? null).toBeNull();
    await a.api.call('delete', `/pmo-reports/schedules/${id}`);
  });

  it('the OData door actually serves the PMO portfolio, and truncation is reported, never silent', async () => {
    const a = await plainAdmin(app, db);
    for (let i = 0; i < 11; i += 1) await makeSite(db, 5);
    await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'integrations.bi_feed'`,
      [JSON.stringify({ enabled: true, row_cap: 1000, owner_ids: [a.user.id] })]);
    try {
      await setReports({ max_rows: 10 });
      const portfolio = await a.api.call('get', '/pmo-reports/portfolio');
      expect(portfolio.status).toBe(200);
      expect(portfolio.body.site_count).toBeGreaterThan(10);
      expect((portfolio.body.sites as unknown[]).length).toBe(10);
      expect(portfolio.body.truncated).toBe(true);
      const odata = await a.api.call('get', '/bi/odata/pmo_portfolio?$top=2&$count=true');
      expect(odata.status).toBe(200);
      expect(Array.isArray(odata.body.value)).toBe(true);
      expect((odata.body.value as unknown[]).length).toBeLessThanOrEqual(2);
      expect(typeof odata.body['@odata.count']).toBe('number');
      const meta = await a.api.call('get', '/bi/odata/$metadata');
      expect(meta.status).toBe(200);
      expect(meta.text).toContain('pmo_portfolio');
    } finally {
      await setReports({});
      await db.query(`UPDATE settings SET value = '{"enabled": false, "row_cap": 1000, "owner_ids": []}'::jsonb WHERE key = 'integrations.bi_feed'`);
    }
  });
});
