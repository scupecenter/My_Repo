import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  criticalTestedPct, isOverduePlan, matchingPlans, nextTestDate,
  restoreDrillExercise, withinTarget, type ContinuityPlan,
} from '../src/pmo-risk/continuity';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312316_feat22_continuity.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312316_feat22_continuity/migration.sql'),
  'utf8');

const plan: ContinuityPlan = {
  id: 'p1', code: 'BCP-1', serviceName: 'Billing', siteId: 's1',
  criticality: 'critical', state: 'active', rtoMinutes: 240, rpoMinutes: 60,
  lastTestedAt: '2026-06-01', nextTestAt: '2026-11-28',
};

describe('FEAT-22 continuity', () => {
  it('accept: an overdue plan is on the risk dashboard list', () => {
    expect(isOverduePlan(plan, '2026-12-31')).toBe(true);
    expect(isOverduePlan({ ...plan, nextTestAt: '2027-06-01' }, '2026-12-31')).toBe(false);
    expect(sql).toContain('overdue_plans');
  });

  it('accept: a restore drill result appears as an exercise with measured times', () => {
    const e = restoreDrillExercise({
      planId: 'p1', drillRef: 'ARC12-1', performedAt: '2026-12-31',
      measuredRtoMinutes: 180, measuredRpoMinutes: 30,
    });
    expect(e.kind).toBe('restore_drill');
    expect(e.achievedRtoMinutes).toBe(180);
    expect(withinTarget(plan, e)).toBe(true);
    expect(sql).toContain('continuity_restore_drill_record');
    expect(sql).toContain('arc12_restore_drill');
  });

  it('matching plan for a major incident, KPI and next test', () => {
    expect(matchingPlans([plan], { serviceName: 'billing' })).toHaveLength(1);
    expect(matchingPlans([plan], { siteId: 's1' })).toHaveLength(1);
    expect(matchingPlans([plan], { serviceName: 'CRM' })).toHaveLength(0);
    expect(criticalTestedPct([plan], '2026-12-31')).toBe(0);
    expect(nextTestDate('2026-12-31', 180)).toBe('2027-06-29');
  });

  it('migration+mirror identical; plans, exercises, activations, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'continuity_plans', 'continuity_exercises', 'continuity_activations',
      'continuity_plan_activate', 'emergency_cards', 'due_reminders',
      "'continuity'", '"enabled":false', 'RISK_MANAGER', 'OM_MANAGER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});
