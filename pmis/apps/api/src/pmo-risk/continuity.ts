// FEAT-22: business continuity rules. Pure mirrors of the SQL doors:
// an overdue plan is an active plan whose next test date has passed, a
// restore drill becomes an exercise with measured times, and a major
// incident is offered the plan matching its service or site.

export interface ContinuityPlan {
  id: string; code: string; serviceName: string; siteId: string | null;
  criticality: 'critical' | 'high' | 'medium' | 'low';
  state: 'draft' | 'active' | 'retired';
  rtoMinutes: number; rpoMinutes: number;
  lastTestedAt: string | null; nextTestAt: string | null;
}

export interface ContinuityExercise {
  id: string; planId: string;
  kind: 'tabletop' | 'restore_drill' | 'emergency_drill' | 'failover';
  performedAt: string | null;
  achievedRtoMinutes: number | null; achievedRpoMinutes: number | null;
  result: 'pass' | 'fail' | 'partial' | null;
}

export function isOverduePlan(plan: ContinuityPlan, today: string): boolean {
  return plan.state === 'active' && plan.nextTestAt !== null && plan.nextTestAt < today;
}

export function nextTestDate(performedAt: string, intervalDays: number): string {
  const d = new Date(`${performedAt}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + intervalDays);
  return d.toISOString().slice(0, 10);
}

export function criticalTestedPct(plans: ContinuityPlan[], today: string): number {
  const critical = plans.filter(
    (p) => p.state === 'active' && (p.criticality === 'critical' || p.criticality === 'high'));
  if (critical.length === 0) return 100;
  const tested = critical.filter(
    (p) => p.lastTestedAt !== null && p.nextTestAt !== null && p.nextTestAt >= today).length;
  return Math.round((100 * tested) / critical.length);
}

export function withinTarget(
  plan: ContinuityPlan, exercise: ContinuityExercise): boolean | null {
  if (exercise.achievedRtoMinutes === null) return null;
  return exercise.achievedRtoMinutes <= plan.rtoMinutes;
}

export function matchingPlans(
  plans: ContinuityPlan[], incident: { serviceName?: string; siteId?: string },
): ContinuityPlan[] {
  return plans.filter((p) => p.state === 'active' && (
    (incident.serviceName !== undefined
      && p.serviceName.toLowerCase() === incident.serviceName.toLowerCase())
    || (incident.siteId !== undefined && p.siteId === incident.siteId)));
}

export function restoreDrillExercise(input: {
  planId: string; drillRef: string; performedAt: string;
  measuredRtoMinutes: number; measuredRpoMinutes: number;
}): ContinuityExercise & { sourceKind: string; sourceRef: string } {
  return {
    id: '', planId: input.planId, kind: 'restore_drill',
    performedAt: input.performedAt,
    achievedRtoMinutes: input.measuredRtoMinutes,
    achievedRpoMinutes: input.measuredRpoMinutes,
    result: null, sourceKind: 'arc12_restore_drill', sourceRef: input.drillRef,
  };
}
