import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  compliancePct, evaluateReadiness, evaluateSla, firstPassYieldPct,
  hypercareExitOk, OM_READINESS_METRICS,
} from '../src/om/om-readiness.rules';
import { loggedIn, makeAdmin, startApp, superDb, type Api } from './helpers';

/**
 * Operational Readiness + Hypercare + SLA (999728): blocker fail is
 * NO_GO, owned conditional fail is CONDITIONAL_GO, unowned conditional
 * fail is NO_GO, approved waiver counts as pass; GO at PAC opens
 * Hypercare; SLA targets tighten inside Hypercare; ratios NULL at N=0;
 * door tables refuse a direct application read.
 */
const sql = readFileSync(
  resolve(__dirname, '../prisma/migrations/202701021347_om_readiness_sla/migration.sql'), 'utf8');
const mirror = readFileSync(resolve(__dirname, '../../../db/sql/202701021347_om_readiness_sla.sql'), 'utf8');

describe('om readiness gate (pure rules)', () => {
  it('the Prisma copy is the same file as the db/sql mirror', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('NULL when N=0');
    for (const t of ['om_readiness_assessments', 'om_hypercare_windows', 'om_sla_measurements']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
    }
  });

  it('blocker, conditional, waiver and score decisions', () => {
    const base = [
      { key: 'noc_alarm', severity: 'blocker' as const, status: 'pass' as const },
      { key: 'spares', severity: 'conditional' as const, status: 'pass' as const },
    ];
    expect(evaluateReadiness(base).decision).toBe('GO');
    expect(evaluateReadiness([
      { key: 'noc_alarm', severity: 'blocker', status: 'fail' }, ...base.slice(1),
    ]).decision).toBe('NO_GO');
    expect(evaluateReadiness([
      base[0]!,
      { key: 'spares', severity: 'conditional', status: 'fail', owner: 'OM', due_at: '2026-01-15' },
      ...Array.from({ length: 8 }, (_, i) => ({
        key: `c${i}`, severity: 'cosmetic' as const, status: 'pass' as const,
      })),
    ]).decision).toBe('CONDITIONAL_GO');
    expect(evaluateReadiness([
      base[0]!, { key: 'spares', severity: 'conditional', status: 'fail' },
    ]).decision).toBe('NO_GO');
    expect(evaluateReadiness([
      { key: 'noc_alarm', severity: 'blocker', status: 'fail',
        waiver_approved: true, waiver_reason: 'steering exception 12' },
    ]).decision).toBe('GO');
    expect(evaluateReadiness([]).score_pct).toBeNull();
    expect(evaluateReadiness([]).decision).toBe('NO_GO');
  });

  it('sla clock, hypercare tightening, exit and null ratios', () => {
    const sla = evaluateSla({
      priority: 'P1', opened_at: '2026-01-10T00:00:00Z',
      first_ack_at: '2026-01-10T00:10:00Z',
      restored_at: '2026-01-10T03:00:00Z', paused_minutes: 30,
    });
    expect(sla.response_minutes).toBe(10);
    expect(sla.resolution_minutes).toBe(150);
    expect(sla.response_breached).toBe(false);
    expect(sla.resolution_breached).toBe(false);
    const hc = evaluateSla({
      priority: 'P1', hypercare: true, opened_at: '2026-01-10T00:00:00Z',
      first_ack_at: '2026-01-10T00:10:00Z',
    });
    expect(hc.response_target_minutes).toBe(7.5);
    expect(hc.response_breached).toBe(true);
    expect(hypercareExitOk({ critical_open: 0, uptime_pct: 99.5 })).toBe(true);
    expect(hypercareExitOk({ critical_open: 1, uptime_pct: 99.5 })).toBe(false);
    expect(hypercareExitOk({ critical_open: 0, uptime_pct: 98 })).toBe(false);
    expect(firstPassYieldPct(0, 0)).toBeNull();
    expect(compliancePct(0, 0)).toBeNull();
    expect(OM_READINESS_METRICS).toContain('sla_breached_open');
  });
});

describe('om readiness doors (999728)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  const REGION = 98;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    await db.query(`DELETE FROM om_hypercare_windows WHERE site_code LIKE 'omr-%'`);
    await db.query(`DELETE FROM om_readiness_assessments WHERE source_ref LIKE 'omr-%'`);
    await db.query(`DELETE FROM om_sla_measurements WHERE source_ref LIKE 'omr-%'`);
    // om.readiness is OFF by default; activate from Settings for the doors.
    await db.query(`UPDATE settings SET value = value || '{"enabled": true}'::jsonb WHERE key = 'om.readiness'`);
  });
  afterAll(async () => {
    await db.query(`DELETE FROM om_hypercare_windows WHERE site_code LIKE 'omr-%'`);
    await db.query(`DELETE FROM om_readiness_assessments WHERE source_ref LIKE 'omr-%'`);
    await db.query(`DELETE FROM om_sla_measurements WHERE source_ref LIKE 'omr-%'`);
    await db.end();
    await app.close();
  });

  async function adminApi(): Promise<Api> {
    return loggedIn(app, await makeAdmin(db));
  }

  it('GO at PAC opens Hypercare; NO_GO does not', async () => {
    const api = await adminApi();
    const go = await api.call('post', '/om/readiness/assessments', {
      source_ref: 'omr-go', region_id: REGION, site_code: 'omr-site-1',
      discipline: 'TE', trigger_type: 'PAC',
      criteria: [
        { key: 'noc_alarm', severity: 'blocker', status: 'pass' },
        { key: 'spares', severity: 'conditional', status: 'pass' },
      ],
    });
    expect(go.status).toBe(200);
    expect(go.body.decision).toBe('GO');
    expect(go.body.hypercare_id).toBeTruthy();

    const nogo = await api.call('post', '/om/readiness/assessments', {
      source_ref: 'omr-nogo', region_id: REGION, site_code: 'omr-site-2',
      discipline: 'CW', trigger_type: 'HOTO',
      criteria: [{ key: 'safety', severity: 'blocker', status: 'fail' }],
    });
    expect(nogo.status).toBe(200);
    expect(nogo.body.decision).toBe('NO_GO');
    expect(nogo.body.hypercare_id).toBeFalsy();
    expect(nogo.body.blockers).toContain('safety');
  });

  it('sla measurement and indicators read back', async () => {
    const api = await adminApi();
    const sla = await api.call('post', '/om/sla/measurements', {
      source_ref: 'omr-sla-1', region_id: REGION, site_code: 'omr-site-1',
      priority: 'P1', opened_at: '2026-01-10T00:00:00Z',
      first_ack_at: '2026-01-10T00:10:00Z',
      restored_at: '2026-01-10T03:00:00Z', paused_minutes: 30,
    });
    expect(sla.status).toBe(200);
    expect(sla.body.sla.resolution_minutes).toBe(150);

    const ind = await api.call('get',
      `/om/readiness/indicators?region_id=${REGION}&from=2020-01-01&to=2030-01-01`);
    expect(ind.status).toBe(200);
    const rows = ind.body.rows as { metric: string; value: number | null }[];
    expect(rows.find((r) => r.metric === 'readiness_go')?.value).toBeGreaterThanOrEqual(1);
    expect(rows.find((r) => r.metric === 'sla_resolution_pct')?.value).toBe(100);
  });
});
