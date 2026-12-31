import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  alarmsSuppressed, changeApprovalError, declaresMajor, DEFAULT_SETTINGS,
  impactTotals, proposedProblem, windowConflicts, type FaultOccurrence,
} from '../src/om-problems/om-problems.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312351_om_problem_major_change/migration.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'db/sql/202612312351_om_problem_major_change.sql'), 'utf8');

const fault = (ticket: string, daysAgo: number, over: Partial<FaultOccurrence> = {}): FaultOccurrence => ({
  ticket_ref: ticket, asset_ref: 'RADIO-7', cause: 'psu_failure',
  severity: 'major', hub_site: false,
  occurred_at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
  ...over,
});

describe('FEAT-15 problem, major incident and network change', () => {
  it('a third fault on one radio in 30 days proposes one problem', () => {
    const faults = [fault('T-1', 20), fault('T-2', 10), fault('T-3', 1)];
    const p = proposedProblem(faults, DEFAULT_SETTINGS, new Date());
    expect(p).toMatchObject({ asset_ref: 'RADIO-7', cause: 'psu_failure' });
    expect(p!.ticket_refs).toEqual(['T-1', 'T-2', 'T-3']);
    expect(proposedProblem(faults.slice(0, 2), DEFAULT_SETTINGS, new Date())).toBeNull();
    const old = [fault('T-1', 90), fault('T-2', 80), fault('T-3', 1)];
    expect(proposedProblem(old, DEFAULT_SETTINGS, new Date())).toBeNull();
  });

  it('a critical fault on a hub declares a major incident', () => {
    expect(declaresMajor(fault('T-9', 0, { severity: 'critical', hub_site: true }),
      DEFAULT_SETTINGS)).toBe(true);
    expect(declaresMajor(fault('T-9', 0, { severity: 'critical' }),
      DEFAULT_SETTINGS)).toBe(false);
  });

  it('impact lists sites behind the ticket and user-minutes', () => {
    const t = impactTotals([
      { site_id: 's1', users_affected: 100, minutes: 30 },
      { site_id: 's2', users_affected: 50, minutes: 30 },
      { site_id: 's1', users_affected: 10, minutes: 10 },
    ]);
    expect(t.sites).toEqual(['s1', 's2']);
    expect(t.users_affected).toBe(160);
    expect(t.user_minutes).toBe(4600);
  });

  it('a change without rollback cannot be approved', () => {
    const base = {
      state: 'draft', implementer_id: 'u1',
      window_start: '2027-01-01T00:00:00Z', window_end: '2027-01-01T04:00:00Z',
    };
    expect(changeApprovalError({ ...base, rollback: null }, 'u2'))
      .toContain('without rollback');
    expect(changeApprovalError({ ...base, rollback: 'restore snapshot' }, 'u1'))
      .toContain('differ from implementer');
    expect(changeApprovalError({ ...base, rollback: 'restore snapshot' }, 'u2'))
      .toBeNull();
    const approved = [{ ...base, state: 'approved', rollback: 'x' }];
    expect(windowConflicts({ ...base, rollback: 'x' }, approved)).toBe(1);
    expect(alarmsSuppressed(new Date('2027-01-01T02:00:00Z'), approved)).toBe(true);
    expect(alarmsSuppressed(new Date('2027-01-01T06:00:00Z'), approved)).toBe(false);
  });

  it('migration+mirror identical; tables, doors, settings, RLS', () => {
    expect(mirror).toBe(sql);
    for (const t of ['om_problems', 'om_problem_tickets', 'om_major_incidents',
      'om_incident_updates', 'om_impacts', 'network_changes', 'om_fault_occurrences']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
    }
    for (const f of ['om_fault_record', 'om_major_save', 'om_impact_json',
      'network_change_save', 'om_change_window_json', 'om_problem_change_kpi_json']) {
      expect(sql).toContain(f);
    }
    expect(sql).toContain("'om.problem_change'");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('without rollback cannot be approved');
    expect(sql).not.toContain('CREATE TABLE IF NOT EXISTS public.om_tickets');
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
describe('FEAT-15 execution proof as sham_app', () => {
  it('om problem save, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.om_problem_save($1::jsonb, 'feat15 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-PRB-1", "title": "exec problem", "state": "open"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-PRB-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.om_problems_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-PRB-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.om_problems WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.om_problems_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-PRB-1');
      await expectRefused(() => execDb.query(
        `SELECT public.om_problem_save($1::jsonb, 'feat15 anon')`,
        [JSON.stringify({"code": "EXEC-PRB-1", "title": "exec problem", "state": "open"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
