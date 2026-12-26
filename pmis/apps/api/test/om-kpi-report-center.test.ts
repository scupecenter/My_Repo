import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service';
import { Prisma } from '../src/generated/prisma/client';
import {
  avgMinutes, dlpAgingBuckets, dlpAvgAgeDays, mtbfHours, mttrHours,
  isApprovedMaintenance, netMinutes, OM_KPI_METRICS, oncallAckPct,
  oncallCoveragePct, slaPct, uptimePct,
} from '../src/reports/om-kpi.rules';
import { loggedIn, makeAdmin, startApp, superDb, type Api } from './helpers';

/**
 * O&M KPI pack 6/8 (999725): Uptime/MTTR/MTBF/SLA response+resolution/DLP
 * aging/on-call as the om_kpi ready report inside the Report Center.
 * Arithmetic is pinned twice: the pure rules and the om_kpi_json door over
 * seeded NOC/ticket/on-call rows. Every ratio is NULL when N = 0. The
 * source tables are door tables: a direct application read is refused.
 */
const sql = readFileSync(
  resolve(__dirname, '../prisma/migrations/999725_om_kpi_report_center/migration.sql'), 'utf8');
const mirror = readFileSync(resolve(__dirname, '../../../db/sql/999725_om_kpi_report_center.sql'), 'utf8');

describe('om kpi formulas (pure rules)', () => {
  it('the Prisma copy is the same file as the db/sql mirror', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('NULL when N=0');
    for (const t of ['om_noc_events', 'om_tickets', 'om_oncall_shifts']) {
      // Unified IF NOT EXISTS base shared with 999724 (#4463): either
      // carrier lands first on a fresh database, one schema only.
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(sql).toContain(`ALTER TABLE public.${t} ADD COLUMN IF NOT EXISTS`);
    }
    // One engine, one DLP source, one OFF ingest door, empty scope closed.
    expect(sql).toContain('om_metrics_engine(jsonb)');
    expect(sql).toContain('om_kpi_ingest(jsonb)');
    expect(sql).toContain('om kpi ingest is switched off (om.metrics)');
    expect(sql).toContain('empty region scope is closed');
    expect(sql).not.toContain('warranty_dlp');
    expect(sql).not.toContain("'om.kpi'");
    expect(sql).toContain("key = 'om.metrics'");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('approved_maintenance');
    expect(sql).toContain('documented_paused_minutes');
    expect(sql).toContain('owning_unit');
    expect(sql).toContain('custody_holder');
    expect(sql).not.toContain('tenant' + '_id');
  });

  it('uptime/mttr/mtbf arithmetic over a 31-day period', () => {
    // 2 unplanned episodes, 60 + 120 = 180 downtime minutes, period 44640,
    // approved maintenance 1440: (1 - 180/43200)*100 and 43020/60/2.
    expect(uptimePct(180, 44640, 2, 1440)).toBe(99.5833);
    expect(mttrHours([60, 120])).toBe(1.5);
    expect(mtbfHours(180, 44640, 2, 1440)).toBe(358.5);
  });

  it('sla, dlp aging and on-call arithmetic', () => {
    expect(slaPct(1, 2)).toBe(50);
    expect(avgMinutes([20, 90])).toBe(55);
    expect(avgMinutes([300, 400])).toBe(350);
    expect(dlpAvgAgeDays([40, 152])).toBe(96);
    expect(dlpAgingBuckets([10, 40, 75, 152])).toEqual([1, 1, 1, 1]);
    expect(dlpAgingBuckets([30, 31, 60, 61, 90, 91])).toEqual([1, 2, 2, 1]);
    expect(oncallAckPct(1, 2)).toBe(50);
    expect(oncallCoveragePct(1440, 44640, 2)).toBe(3.2258);
  });

  it('approved maintenance and documented paused exclusions', () => {
    expect(isApprovedMaintenance(true, true)).toBe(true);
    expect(isApprovedMaintenance(true, false)).toBe(false);
    expect(isApprovedMaintenance(false, true)).toBe(false);
    expect(netMinutes(180, 30)).toBe(150);
    expect(netMinutes(20, 90)).toBe(0);
    expect(netMinutes(20, -5)).toBe(20);
  });

  it('every ratio/average is NULL when N = 0, never 0 or 100', () => {
    expect(uptimePct(0, 44640, 0)).toBeNull();
    expect(mttrHours([])).toBeNull();
    expect(mtbfHours(0, 44640, 0)).toBeNull();
    expect(slaPct(0, 0)).toBeNull();
    expect(avgMinutes([])).toBeNull();
    expect(dlpAvgAgeDays([])).toBeNull();
    expect(oncallAckPct(0, 0)).toBeNull();
    expect(oncallCoveragePct(0, 44640, 0)).toBeNull();
    expect(dlpAgingBuckets([])).toEqual([0, 0, 0, 0]);
  });
});

describe('om kpi ready report in the Report Center (999725)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  const REGION = 97;
  const refs = ['om6-n1', 'om6-n2', 'om6-n3', 'om6-t1', 'om6-t2', 'om6-d1', 'om6-d2', 'om6-s1', 'om6-s2'];

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    // One om.metrics key, OFF by default: enable it for the report runs.
    await db.query(
      `INSERT INTO settings (key, value, description, updated_at)
       VALUES ('om.metrics',
         '{"version":0,"enabled":true,"uptime_target_pct":99.5,
           "response_minutes":{"critical":30,"high":60,"medium":240,"low":480},
           "resolution_minutes":{"critical":240,"high":480,"medium":1440,"low":4320},
           "dlp_aging_days":[30,60,90],"ai":{"can_execute":false}}'::jsonb,
         'test enable', now())
       ON CONFLICT (key) DO UPDATE
         SET value = settings.value || '{"enabled":true}'::jsonb`);
    await db.query(`DELETE FROM om_noc_events WHERE source_ref LIKE 'om6-%'`);
    await db.query(`DELETE FROM om_tickets WHERE source_ref LIKE 'om6-%'`);
    await db.query(`DELETE FROM om_oncall_shifts WHERE source_ref LIKE 'om6-%'`);
    // January 2020, region 97: 2 unplanned episodes (60 + 120 min) in
    // unit-a/custody-a and one approved-maintenance episode that must
    // never count as downtime. A planned-but-unapproved episode in
    // unit-b (documented paused 30 of 90 min) counts only unfiltered.
    await db.query(
      `INSERT INTO om_noc_events (source_ref, region_id, severity, planned, approved_maintenance,
                                  documented_paused_minutes, owning_unit, custody_holder,
                                  started_at, restored_at) VALUES
       ('om6-n1', $1, 'critical', false, false, 0, 'unit-a', 'custody-a', '2020-01-10T00:00:00Z', '2020-01-10T01:00:00Z'),
       ('om6-n2', $1, 'high', false, false, 0, 'unit-a', 'custody-a', '2020-01-20T00:00:00Z', '2020-01-20T02:00:00Z'),
       ('om6-n3', $1, 'low', true, true, 0, 'unit-a', 'custody-a', '2020-01-05T00:00:00Z', '2020-01-06T00:00:00Z'),
       ('om6-n4', $1, 'low', true, false, 30, 'unit-b', 'custody-b', '2020-01-06T00:00:00Z', '2020-01-06T01:30:00Z')`, [REGION]);
    await db.query(
      `INSERT INTO om_tickets (source_ref, region_id, severity, status, dlp, documented_paused_minutes,
                               owning_unit, custody_holder, opened_at, first_response_at, resolved_at, dlp_due_at) VALUES
       ('om6-t1', $1, 'critical', 'resolved', false, 0, 'unit-a', 'custody-a', '2020-01-10T00:00:00Z', '2020-01-10T00:20:00Z', '2020-01-10T05:00:00Z', NULL),
       ('om6-t2', $1, 'high', 'resolved', false, 0, 'unit-a', 'custody-a', '2020-01-11T00:00:00Z', '2020-01-11T01:30:00Z', '2020-01-11T06:40:00Z', NULL),
       ('om6-d1', $1, 'medium', 'open', true, 0, 'unit-a', 'custody-a', '2019-12-22T00:00:00Z', NULL, NULL, NULL),
       ('om6-d2', $1, 'medium', 'open', true, 0, 'unit-a', 'custody-a', '2019-09-01T00:00:00Z', NULL, NULL, '2020-01-01T00:00:00Z')`, [REGION]);
    await db.query(
      `INSERT INTO om_oncall_shifts (source_ref, region_id, owning_unit, custody_holder, starts_at, ends_at, acknowledged_at) VALUES
       ('om6-s1', $1, 'unit-a', 'custody-a', '2020-01-10T00:00:00Z', '2020-01-10T12:00:00Z', '2020-01-10T00:15:00Z'),
       ('om6-s2', $1, 'unit-a', 'custody-a', '2020-01-11T00:00:00Z', '2020-01-11T12:00:00Z', NULL)`, [REGION]);
    void refs;
  });
  afterAll(async () => {
    await db.query(
      `UPDATE settings SET value = value || '{"enabled":false}'::jsonb
        WHERE key = 'om.metrics'`);
    await db.query(`DELETE FROM om_noc_events WHERE source_ref LIKE 'om6-%'`);
    await db.query(`DELETE FROM om_tickets WHERE source_ref LIKE 'om6-%'`);
    await db.query(`DELETE FROM om_oncall_shifts WHERE source_ref LIKE 'om6-%'`);
    await db.end();
    await app.close();
  });

  async function adminApi(): Promise<Api> {
    return loggedIn(app, await makeAdmin(db));
  }

  it('is offered in the ready-report library under Operations, source om_kpi', async () => {
    const api = await adminApi();
    const lib = await api.call('get', '/reports/ready');
    expect(lib.status).toBe(200);
    expect(lib.body.groups.map((g: { key: string }) => g.key)).toContain('operations');
    expect(lib.body.items.find((i: { key: string }) => i.key === 'om_kpi'))
      .toMatchObject({ group: 'operations', source_kind: 'om_kpi' });
  });

  it('runs with the approved formulas over NOC, ticket and on-call sources', async () => {
    const api = await adminApi();
    const run = await api.call('post', '/reports/ready/om_kpi/run',
      { region_id: REGION, from: '2020-01-01', to: '2020-01-31',
        owning_unit: 'unit-a', custody_holder: 'custody-a' });
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    expect(run.body.params).toMatchObject({ owning_unit: 'unit-a', custody_holder: 'custody-a' });
    const rows = run.body.rows as { metric: string; value: number | null; n: number }[];
    expect(rows.map((r) => r.metric)).toEqual([...OM_KPI_METRICS]);
    const v = Object.fromEntries(rows.map((r) => [r.metric, r.value]));
    expect(v).toMatchObject({
      uptime_pct: 99.5833, downtime_minutes: 180, approved_maintenance_minutes: 1440,
      mttr_hours: 1.5, mtbf_hours: 358.5,
      sla_response_pct: 50, sla_response_avg_minutes: 55,
      sla_resolution_pct: 50, sla_resolution_avg_minutes: 350,
      sla_response_pct_p1: 100, sla_resolution_pct_p1: 0,
      sla_response_pct_p2: 0, sla_resolution_pct_p2: 100,
      sla_response_pct_p3: null, sla_resolution_pct_p3: null,
      sla_response_pct_p4: null, sla_resolution_pct_p4: null,
      dlp_open_count: 2, dlp_avg_age_days: 96,
      dlp_aging_bucket_1: 0, dlp_aging_bucket_2: 1, dlp_aging_bucket_3: 0, dlp_aging_bucket_4: 1,
      dlp_overdue_count: 1,
      oncall_ack_pct: 50, oncall_ack_avg_minutes: 15, oncall_coverage_pct: 3.2258,
      telemetry_readings_count: 0, telemetry_mapped_pct: null,
      telemetry_unmapped_count: 0,
    });
  });

  it('unfiltered run counts planned-unapproved, net of documented paused; other unit does not leak into unit-a', async () => {
    const api = await adminApi();
    const all = await api.call('post', '/reports/ready/om_kpi/run',
      { region_id: REGION, from: '2020-01-01', to: '2020-01-31' });
    const av = Object.fromEntries((all.body.rows as { metric: string; value: number | null }[])
      .map((r) => [r.metric, r.value]));
    // 180 + (90 - 30 documented paused) = 240; approved maintenance excluded.
    expect(av.downtime_minutes).toBe(240);
    const b = await api.call('post', '/reports/ready/om_kpi/run',
      { region_id: REGION, from: '2020-01-01', to: '2020-01-31', owning_unit: 'unit-b' });
    const bv = Object.fromEntries((b.body.rows as { metric: string; value: number | null; n: number }[])
      .map((r) => [r.metric, r.value]));
    expect(bv.downtime_minutes).toBe(60);
    expect(bv.sla_response_pct).toBeNull();
    expect(bv.dlp_open_count).toBe(0);
  });

  it('returns NULL for every ratio when N = 0 (empty region)', async () => {
    const api = await adminApi();
    const run = await api.call('post', '/reports/ready/om_kpi/run',
      { region_id: 96, from: '2020-01-01', to: '2020-01-31' });
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    const rows = run.body.rows as { metric: string; value: number | null; n: number }[];
    for (const r of rows) {
      expect(r.n).toBe(0);
      if (r.metric.endsWith('_count') || r.metric.includes('_bucket_')) expect(r.value).toBe(0);
      else expect(r.value).toBeNull();
    }
  });

  it('negative RLS: the application role cannot read the source tables directly', async () => {
    const svc = app.get(DbService);
    for (const t of ['om_noc_events', 'om_tickets', 'om_oncall_shifts']) {
      const r = await db.query(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = $1`, [t]);
      expect(r.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      await expect(
        svc.tx.$queryRaw(Prisma.sql`SELECT count(*)::bigint AS n FROM ${Prisma.raw(t)}`),
      ).rejects.toThrow();
    }
  });
});
