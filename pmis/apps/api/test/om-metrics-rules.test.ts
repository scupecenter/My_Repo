import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dlpBucket, omMetrics } from '../src/om/om-metrics.rules';

const sql = readFileSync(
  resolve(__dirname, '../prisma/migrations/999748_om_metrics_reports/migration.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../../../db/sql/999748_om_metrics_reports.sql'), 'utf8');
const sql725 = readFileSync(
  resolve(__dirname, '../prisma/migrations/999725_om_kpi_report_center/migration.sql'), 'utf8');

describe('O&M metrics (999748, PR6): approved formulas', () => {
  it('uptime, MTTR, MTBF and SLA compliance from one worked example', () => {
    const m = omMetrics({
      periodHours: 720, approvedMaintenanceHours: 72, downtimeHours: 7.2, failures: 4,
      restoredTotal: 4, restoredOnTime: 3, restoreHoursTotal: 7.2,
      responseTotal: 4, responseOnTime: 2,
    });
    // (1 - 7.2/(720-72))*100; (720-72-7.2)/4; sum(restored-opened-paused)/4.
    expect(m.uptimePct).toBe(98.8889);
    expect(m.mttrHours).toBe(1.8);
    expect(m.mtbfHours).toBe(160.2);
    expect(m.slaCompliancePct).toBe(75);
    expect(m.slaResponsePct).toBe(50);
  });

  it('empty period yields nulls, never invented numbers', () => {
    const m = omMetrics({
      periodHours: 0, approvedMaintenanceHours: 0, downtimeHours: 0, failures: 0,
      restoredTotal: 0, restoredOnTime: 0, restoreHoursTotal: 0,
    });
    expect(m).toEqual({
      uptimePct: null, mttrHours: null, mtbfHours: null,
      slaCompliancePct: null, slaResponsePct: null,
    });
    // N=0 failures in a non-empty period: uptime/MTBF stay NULL, never 100.
    expect(omMetrics({
      periodHours: 720, approvedMaintenanceHours: 72, downtimeHours: 0, failures: 0,
      restoredTotal: 0, restoredOnTime: 0, restoreHoursTotal: 0,
    }).uptimePct).toBeNull();
  });

  it('uptime follows the exact formula with no clamping', () => {
    expect(omMetrics({
      periodHours: 10, approvedMaintenanceHours: 0, downtimeHours: 25, failures: 1,
      restoredTotal: 1, restoredOnTime: 0, restoreHoursTotal: 25,
    }).uptimePct).toBe(-150);
  });

  it('DLP aging buckets at the approved edges', () => {
    expect(dlpBucket(0)).toBe('bucket_0_30');
    expect(dlpBucket(30)).toBe('bucket_0_30');
    expect(dlpBucket(31)).toBe('bucket_31_60');
    expect(dlpBucket(60)).toBe('bucket_31_60');
    expect(dlpBucket(61)).toBe('bucket_61_90');
    expect(dlpBucket(90)).toBe('bucket_61_90');
    expect(dlpBucket(91)).toBe('bucket_91_plus');
  });

  it('migration mirror is byte-identical and keeps every invariant', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('project_id      uuid NOT NULL');
    expect(sql).toContain("om_metrics_scope_check('report_center'");
    expect(sql).toContain("om_metrics_scope_check('exports'");
    expect(sql).toContain('T_approved_maintenance');
    expect(sql).toContain('sla_by_priority');
    expect(sql).not.toContain('FROM public.om_faults');
    expect(sql).not.toMatch(/tenant_id|DROP TRIGGER|DROP POLICY/);
  });

  it('one om.metrics key OFF by default carries KPI targets; no second key', () => {
    expect(sql).toContain('"enabled": false');
    expect(sql).toContain('"response_minutes"');
    expect(sql).toContain('"resolution_minutes"');
    expect(sql).not.toContain("'om.kpi'");
    expect(sql725).not.toContain("'om.kpi'");
    expect(sql725).toContain("key = 'om.metrics'");
    expect(sql725).toContain('"enabled":false');
  });

  it('999725 unified IF NOT EXISTS tables shared with 999724; one engine/DLP', () => {
    for (const t of ['om_noc_events', 'om_tickets', 'om_oncall_shifts']) {
      expect(sql725).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(sql725).toContain(`ALTER TABLE public.${t} ADD COLUMN IF NOT EXISTS`);
    }
    expect(sql).toContain('om_metrics_engine');
    expect(sql).not.toContain('warranty_dlp');
    expect(sql725).not.toContain('warranty_dlp');
    expect(sql725).toContain('approved_maintenance');
    expect(sql725).toContain('documented_paused_minutes');
    expect(sql725).toContain('telemetry_mapped_pct');
    expect(sql725).toContain('telemetry_unmapped_count');
  });
});
