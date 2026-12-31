/**
 * FEAT-15 problem / major incident / network change: pure rules shared
 * by the API and its tests. The database doors of
 * 202612312351_om_problem_major_change enforce the same rules again;
 * these functions exist so the accept cases are provable without a DB:
 * a third fault on one asset in the window proposes one problem, a
 * change without rollback cannot be approved, impact aggregates
 * user-minutes, and approved windows suppress alarms.
 */
export interface FaultOccurrence {
  ticket_ref: string; asset_ref: string; cause: string;
  severity: 'critical' | 'major' | 'minor'; hub_site: boolean;
  occurred_at: string;
}
export interface ProblemChangeSettings {
  enabled: boolean; repeat_threshold: number; repeat_window_days: number;
  major_on_critical_hub: boolean; on_call: string[];
}
export const DEFAULT_SETTINGS: ProblemChangeSettings = {
  enabled: true, repeat_threshold: 3, repeat_window_days: 30,
  major_on_critical_hub: true, on_call: [],
};

/** Occurrences of the same asset+cause inside the window ending at `at`. */
export function repeatCount(
  faults: FaultOccurrence[], assetRef: string, cause: string,
  windowDays: number, at: Date,
): FaultOccurrence[] {
  const from = at.getTime() - windowDays * 86_400_000;
  return faults.filter((f) => f.asset_ref === assetRef && f.cause === cause
    && new Date(f.occurred_at).getTime() >= from
    && new Date(f.occurred_at).getTime() <= at.getTime());
}

/** One proposed problem per asset+cause once the threshold is reached. */
export function proposedProblem(
  faults: FaultOccurrence[], settings: ProblemChangeSettings, at: Date,
): { asset_ref: string; cause: string; ticket_refs: string[] } | null {
  if (!settings.enabled || faults.length === 0) return null;
  const last = faults[faults.length - 1]!;
  const run = repeatCount(faults, last.asset_ref, last.cause,
    settings.repeat_window_days, at);
  if (run.length < settings.repeat_threshold) return null;
  return {
    asset_ref: last.asset_ref, cause: last.cause,
    ticket_refs: [...new Set(run.map((f) => f.ticket_ref))],
  };
}

export function declaresMajor(f: FaultOccurrence, s: ProblemChangeSettings): boolean {
  return s.enabled && s.major_on_critical_hub
    && f.severity === 'critical' && f.hub_site;
}

export interface NetworkChange {
  state: string; rollback: string | null;
  implementer_id: string | null; window_start: string; window_end: string;
}

/** Approval gate: rollback required, approver differs from implementer. */
export function changeApprovalError(
  change: NetworkChange, approverId: string,
): string | null {
  if (!change.rollback || !change.rollback.trim()) {
    return 'a network change without rollback cannot be approved';
  }
  if (change.implementer_id && change.implementer_id === approverId) {
    return 'approver must differ from implementer';
  }
  return null;
}

export function windowConflicts(
  change: NetworkChange, approved: NetworkChange[],
): number {
  return approved.filter((c) => c.state === 'approved'
    && c.window_start < change.window_end
    && c.window_end > change.window_start).length;
}

export function alarmsSuppressed(at: Date, approved: NetworkChange[]): boolean {
  return approved.some((c) => c.state === 'approved'
    && at >= new Date(c.window_start) && at < new Date(c.window_end));
}

export interface ImpactRow {
  site_id: string | null; users_affected: number; minutes: number;
}
export function impactTotals(rows: ImpactRow[]): {
  sites: string[]; users_affected: number; user_minutes: number;
} {
  return {
    sites: [...new Set(rows.map((r) => r.site_id).filter(Boolean) as string[])],
    users_affected: rows.reduce((s, r) => s + r.users_affected, 0),
    user_minutes: rows.reduce((s, r) => s + r.users_affected * r.minutes, 0),
  };
}
