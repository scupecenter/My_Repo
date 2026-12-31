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
