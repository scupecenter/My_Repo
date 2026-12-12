// PMO governance (migration 9922): pure NPV/IRR, delegation, tolerance and red-narrative rules.
export interface CashFlow { period: number; amount: number }

export function npv(flows: CashFlow[], ratePct: number): number {
  const v = flows.reduce((s, f) => s + f.amount / Math.pow(1 + ratePct / 100, f.period), 0);
  return Math.round(v * 100) / 100;
}

export function irr(flows: CashFlow[]): number | null {
  let lo = -99, hi = 1000;
  const flo = npv(flows, lo);
  if (flo === 0) return lo;
  if (Math.sign(flo) === Math.sign(npv(flows, hi))) return null;
  let signLo = Math.sign(flo);
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2, fmid = npv(flows, mid);
    if (Math.abs(fmid) < 0.01) return Math.round(mid * 10000) / 10000;
    if (Math.sign(fmid) === signLo) { lo = mid; } else { hi = mid; }
    signLo = Math.sign(npv(flows, lo));
  }
  return Math.round(((lo + hi) / 2) * 10000) / 10000;
}

export function paybackPeriods(flows: CashFlow[]): number | null {
  let cum = 0;
  for (const f of [...flows].sort((a, b) => a.period - b.period)) {
    cum += f.amount;
    if (cum >= 0 && f.period > 0) return f.period;
  }
  return null;
}

export interface DelegationLimit { limit_amount: number; requires_second_approval_above: number | null }
export function delegationDecision(limit: DelegationLimit | null, amount: number) {
  if (!limit) return { allowed: false, second_approval_required: true, reason: 'no_active_delegation' as const };
  return {
    allowed: amount <= limit.limit_amount,
    second_approval_required: limit.requires_second_approval_above !== null && amount > limit.requires_second_approval_above,
    reason: amount <= limit.limit_amount ? ('within_limit' as const) : ('above_limit' as const),
  };
}

export function withinTolerance(variancePct: number | null, tolerancePct: number | null,
                                varianceDays: number | null, toleranceDays: number | null): boolean {
  return (variancePct === null || tolerancePct === null || Math.abs(variancePct) <= tolerancePct)
      && (varianceDays === null || toleranceDays === null || Math.abs(varianceDays) <= toleranceDays);
}

export function redNarrativeErrors(rag: Record<string, string | null | undefined>,
                                   narrative: string, recoveryPlan: string, decisionNeeded: string,
                                   minChars: number): string[] {
  if (!Object.values(rag).includes('red')) return [];
  const errs: string[] = [];
  if (narrative.trim().length < minChars) errs.push('narrative_too_short');
  if (!recoveryPlan.trim()) errs.push('recovery_plan_required');
  if (!decisionNeeded.trim()) errs.push('decision_needed_required');
  return errs;
}
