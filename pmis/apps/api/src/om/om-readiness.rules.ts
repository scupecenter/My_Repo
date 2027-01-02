/**
 * Operational Readiness + SLA (999728): the approved gate arithmetic as
 * pure functions, mirroring the SQL doors om_readiness_evaluate and
 * om_sla_evaluate. The SQL doors are the single source of figures; these
 * rules pin the same arithmetic for unit tests and callers that already
 * hold the criteria. Every ratio/average is NULL when N = 0.
 */
export type ReadinessDecision = 'GO' | 'CONDITIONAL_GO' | 'NO_GO';
export type CriterionSeverity = 'blocker' | 'conditional' | 'cosmetic';

export interface ReadinessCriterion {
  key: string;
  category?: string;
  severity: CriterionSeverity;
  status: 'pass' | 'fail' | 'na';
  owner?: string;
  due_at?: string;
  waiver_approved?: boolean;
  waiver_reason?: string;
}

export interface ReadinessEvaluation {
  decision: ReadinessDecision;
  score_pct: number | null;
  passed: number;
  failed: number;
  blocker_open: number;
  conditional_open: number;
  blockers: string[];
  min_score_pct: number;
}

const round = (v: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
};

/** Blocker fail = NO_GO; unowned conditional fail = NO_GO; score below
 *  the minimum = NO_GO; owned conditional fail = CONDITIONAL_GO; an
 *  approved waiver with a reason counts as pass. */
export function evaluateReadiness(
  criteria: readonly ReadinessCriterion[],
  minScorePct = 90,
): ReadinessEvaluation {
  let passed = 0;
  let failed = 0;
  let blockerOpen = 0;
  let conditionalOpen = 0;
  let conditionalUnowned = 0;
  const blockers: string[] = [];
  for (const c of criteria) {
    if (c.status === 'na') continue;
    if (c.status === 'pass' || (c.waiver_approved && (c.waiver_reason ?? '').trim() !== '')) {
      passed += 1;
      continue;
    }
    failed += 1;
    if (c.severity === 'blocker') {
      blockerOpen += 1;
      blockers.push(c.key);
    } else if (c.severity === 'conditional') {
      conditionalOpen += 1;
      if (!(c.owner ?? '').trim() || !(c.due_at ?? '').trim()) conditionalUnowned += 1;
    }
  }
  const total = passed + failed;
  const score = total === 0 ? null : round((100 * passed) / total, 4);
  const decision: ReadinessDecision =
    total === 0 || blockerOpen > 0 || conditionalUnowned > 0 || (score ?? 0) < minScorePct
      ? 'NO_GO'
      : conditionalOpen > 0
        ? 'CONDITIONAL_GO'
        : 'GO';
  return {
    decision,
    score_pct: score,
    passed,
    failed,
    blocker_open: blockerOpen,
    conditional_open: conditionalOpen,
    blockers,
    min_score_pct: minScorePct,
  };
}

export type SlaPriority = 'P1' | 'P2' | 'P3' | 'P4';

export interface SlaPolicy { response_minutes: number; resolution_minutes: number }

export const DEFAULT_SLA_POLICIES: Record<SlaPriority, SlaPolicy> = {
  P1: { response_minutes: 15, resolution_minutes: 240 },
  P2: { response_minutes: 60, resolution_minutes: 480 },
  P3: { response_minutes: 240, resolution_minutes: 1440 },
  P4: { response_minutes: 480, resolution_minutes: 4320 },
};

export interface SlaEvaluation {
  priority: SlaPriority;
  hypercare: boolean;
  response_target_minutes: number;
  resolution_target_minutes: number;
  response_minutes: number | null;
  resolution_minutes: number | null;
  response_breached: boolean;
  resolution_breached: boolean;
}

/** Response = first_ack - opened; resolution = restored - opened -
 *  approved paused minutes. Hypercare tightens both targets by the
 *  configured factor. Open past target is BREACHED. */
export function evaluateSla(input: {
  priority: SlaPriority;
  opened_at: string;
  first_ack_at?: string | null;
  restored_at?: string | null;
  paused_minutes?: number;
  hypercare?: boolean;
  as_of?: string;
  policies?: Record<SlaPriority, SlaPolicy>;
  hypercare_factor?: number;
}): SlaEvaluation {
  const policy = (input.policies ?? DEFAULT_SLA_POLICIES)[input.priority];
  const factor = input.hypercare ? (input.hypercare_factor ?? 0.5) : 1;
  const opened = Date.parse(input.opened_at);
  const asOf = Date.parse(input.as_of ?? new Date().toISOString());
  const minutes = (iso: string) => round((Date.parse(iso) - opened) / 60000, 4);
  const responseTarget = policy.response_minutes * factor;
  const resolutionTarget = policy.resolution_minutes * factor;
  const response = input.first_ack_at ? minutes(input.first_ack_at) : null;
  const resolution = input.restored_at
    ? round(minutes(input.restored_at) - (input.paused_minutes ?? 0), 4)
    : null;
  const elapsed = (asOf - opened) / 60000;
  return {
    priority: input.priority,
    hypercare: input.hypercare ?? false,
    response_target_minutes: responseTarget,
    resolution_target_minutes: resolutionTarget,
    response_minutes: response,
    resolution_minutes: resolution,
    response_breached: response !== null ? response > responseTarget : elapsed > responseTarget,
    resolution_breached: resolution !== null
      ? resolution > resolutionTarget
      : elapsed - (input.paused_minutes ?? 0) > resolutionTarget,
  };
}

/** Hypercare exit: critical open within the cap and uptime at/above the
 *  floor (when measured); otherwise the window extends, never closes. */
export function hypercareExitOk(input: {
  critical_open: number;
  uptime_pct?: number | null;
  exit_max_critical_open?: number;
  exit_min_uptime_pct?: number;
}): boolean {
  return input.critical_open <= (input.exit_max_critical_open ?? 0)
    && (input.uptime_pct == null || input.uptime_pct >= (input.exit_min_uptime_pct ?? 99));
}

/** First-pass yield % = 100 * GO / assessments; NULL when N = 0. */
export function firstPassYieldPct(go: number, total: number): number | null {
  return total === 0 ? null : round((100 * go) / total, 4);
}

/** Compliance % = 100 * within target / measured; NULL when N = 0. */
export function compliancePct(withinTarget: number, measured: number): number | null {
  return measured === 0 ? null : round((100 * withinTarget) / measured, 4);
}

export const OM_READINESS_METRICS = [
  'readiness_assessments', 'readiness_go', 'readiness_conditional_go',
  'readiness_no_go', 'readiness_first_pass_yield_pct',
  'readiness_avg_score_pct', 'hypercare_active', 'hypercare_exited',
  'hypercare_exit_on_time_pct', 'sla_response_pct', 'sla_resolution_pct',
  'sla_breached_open',
] as const;
