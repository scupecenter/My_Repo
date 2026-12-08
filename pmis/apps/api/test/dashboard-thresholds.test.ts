import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyDashThresholds, dashThreshold, DASH_THRESHOLD_DEFAULTS, DASH_THRESHOLD_RANGES, resetDashThresholds, type DashThresholdKey } from '../src/dashboard-thresholds/dashboard-thresholds';
import { dashThresholdsPutSchema } from '../src/dashboard-thresholds/dashboard-thresholds.schema';
import { invoicesSummary, staleSummary } from '../src/dashboard/dashboard-ops.rules';

/** Settings review item 1 (migration 2780): the dashboard thresholds. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2780_dashboard_thresholds', 'migration.sql'), 'utf8');
const keys = Object.keys(DASH_THRESHOLD_DEFAULTS) as DashThresholdKey[];

describe('dashboard thresholds', () => {
  afterEach(() => resetDashThresholds());

  it('defaults are the former code values and the SQL defaults match the code', () => {
    expect(DASH_THRESHOLD_DEFAULTS).toEqual({ stale_days: 30, due_soon_days: 7 });
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual(DASH_THRESHOLD_DEFAULTS);
  });

  it('the SQL ranges match the code ranges', () => {
    expect(sql).toContain("hi := CASE k WHEN 'stale_days' THEN 365 ELSE 90 END;");
    expect(DASH_THRESHOLD_RANGES).toEqual({ stale_days: [1, 365], due_soon_days: [1, 90] });
    expect(sql).toContain('lo := 1;');
  });

  it('reads the default until a value is applied, ignores a value out of range, and resets', () => {
    expect(dashThreshold('stale_days')).toBe(30);
    applyDashThresholds({ stale_days: 60, due_soon_days: 91 });
    expect(dashThreshold('stale_days')).toBe(60);
    expect(dashThreshold('due_soon_days')).toBe(7);
    resetDashThresholds();
    expect(dashThreshold('stale_days')).toBe(30);
    expect(keys.length).toBe(2);
  });

  it('the dashboard rules follow the saved numbers', () => {
    const inv = [{ days_to_due: 10, age_days: 1 }, { days_to_due: 3, age_days: 1 }];
    const rows = [{ register_key: 'risks' as const, days_idle: 20 }, { register_key: 'issues' as const, days_idle: 45 }];
    expect(invoicesSummary(inv).due_soon).toBe(1);
    expect(staleSummary(rows).risks.stale).toBe(0);
    applyDashThresholds({ stale_days: 14, due_soon_days: 14 });
    expect(invoicesSummary(inv).due_soon).toBe(2);
    const s = staleSummary(rows);
    expect(s.stale_days).toBe(14);
    expect(s.risks.stale).toBe(1);
    expect(s.issues.stale).toBe(1);
  });

  it('the PUT body is strict: every key, whole numbers inside the range, a reason', () => {
    const ok = { reason: 'Because', stale_days: 30, due_soon_days: 7 };
    expect(dashThresholdsPutSchema.safeParse(ok).success).toBe(true);
    expect(dashThresholdsPutSchema.safeParse({ ...ok, stale_days: 366 }).success).toBe(false);
    expect(dashThresholdsPutSchema.safeParse({ ...ok, due_soon_days: 0 }).success).toBe(false);
    expect(dashThresholdsPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { reason: _r, ...noReason } = ok;
    expect(dashThresholdsPutSchema.safeParse(noReason).success).toBe(false);
  });
});
