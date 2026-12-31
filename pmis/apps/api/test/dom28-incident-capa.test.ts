import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autoOpenInvestigation, capaEscalationLevel, computeIndicators, ltifr,
} from '../src/advanced-ops/incident-capa.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312602_dom28_incident_capa_hse.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312602_dom28_incident_capa_hse/migration.sql'),
  'utf8');

describe('DOM-28 incident investigation, CAPA and HSE indicators', () => {
  it('one lost-time injury and 100,000 hours give LTIFR 10 without typing', () => {
    expect(ltifr(1, 100_000)).toBe(10);
    expect(ltifr(1, 0)).toBeNull();
    const r = computeIndicators({
      incidents: 4, lost_time_injuries: 1, recordable_injuries: 2,
      ptw_count: 40, toolbox_talks: 12, man_hours: 100_000,
    });
    expect(r.ltifr).toBe(10);
    expect(r.trifr).toBe(20);
  });

  it('high severity opens an investigation automatically', () => {
    expect(autoOpenInvestigation('high')).toBe(true);
    expect(autoOpenInvestigation('critical')).toBe(true);
    expect(autoOpenInvestigation('low')).toBe(false);
  });

  it('overdue CAPA escalates by age', () => {
    expect(capaEscalationLevel('2026-12-30', '2026-12-31', 'open')).toBe(1);
    expect(capaEscalationLevel('2026-12-20', '2026-12-31', 'open')).toBe(2);
    expect(capaEscalationLevel('2026-11-01', '2026-12-31', 'open')).toBe(3);
    expect(capaEscalationLevel('2026-11-01', '2026-12-31', 'verified')).toBe(0);
    expect(capaEscalationLevel('2027-01-10', '2026-12-31', 'open')).toBe(0);
  });

  it('migration+mirror identical; auto-open, tick, indicators, stop-work, OFF', () => {
    expect(mirror).toBe(sql);
    for (const s of [
      'incident_auto_open', 'capa_overdue_tick', 'hse_indicators_compute',
      'hse_indicator_months', 'capa_escalations', 'ptw_stop_work_links',
      'ptw_stop_work', 'hse_incident_dashboard_json', 'job_registry',
      'manual_override', '"enabled":false',
    ]) {
      expect(sql).toContain(s);
    }
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('DOM-28 execution proof as sham_app', () => {
  it('hse indicators compute/dashboard execute as sham_app; direct empty; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const computed = await asApp(async () => (await execDb.query(
        `SELECT public.hse_indicators_compute($1::jsonb, 'dom28 exec test') AS j`,
        [JSON.stringify({ period: '2099-01', incidents: 2, lost_time_injuries: 1, recordable_injuries: 1, man_hours: 100000 })])).rows[0].j);
      expect(JSON.stringify(computed)).toContain('2099-01');
      const dash = await asApp(async () => (await execDb.query(
        `SELECT public.hse_incident_dashboard_json() AS j`)).rows[0].j);
      expect(typeof dash.enabled).toBe('boolean');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.hse_indicator_months WHERE period = '2099-01'`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.hse_indicators_compute($1::jsonb, 'dom28 anon')`,
        [JSON.stringify({ period: '2099-02' })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
