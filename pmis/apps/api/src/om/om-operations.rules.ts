/**
 * O&M operations (migration 999724, O&M carrier 5/8): faults, PM/CM/EM work,
 * dispatch, SLA P1-P4, PM plans/job templates with first dues, skills,
 * safety and runbooks, and NOC/alarm/ticket/on-call evidence.
 *
 * No parallel system: the work itself stays a `corrective_work_orders`
 * register record (approval, audit, region scope and Matrix permissions from
 * the register engine); the om_tickets row is only its operational envelope
 * (SLA clock, dispatch, pauses) linked 1:1 to that record. Pure rules here;
 * the database doors in 999724 enforce the same verdicts again.
 *
 * SLA formulas (documented, one definition in TS and SQL):
 *   paused_seconds   = sum of closed pauses + (now - paused_at) while paused
 *   effective_min    = ((end - opened_at) - paused_seconds) / 60
 *   response_due_at  = opened_at + response_minutes[priority] + paused_seconds
 *   resolution_due_at= opened_at + resolution_minutes[priority] + paused_seconds
 *   BREACHED         = effective_min > target while the milestone is unmet;
 *                      stamped once (breached_at) and emitted once through
 *                      the existing automation_event_outbox (dedupe key).
 * A pause counts only when documented: an allowed reason code from Settings
 * plus a note; an undocumented pause is refused, never silently ignored.
 *
 * AI: hard can_execute=false. Nothing in this carrier lets AI/Ask dispatch,
 * pause, resolve or close anything; a person decides (mandatory HITL).
 */
export const OM_AI_CAN_EXECUTE = false as const;

export type OmPriority = "P1" | "P2" | "P3" | "P4";
export type OmWorkType = "fault" | "PM" | "CM" | "EM";
export type OmSlaState = "WITHIN" | "AT_RISK" | "BREACHED" | "MET" | "PAUSED";

export interface OmOperationsSettings {
  enabled: boolean;
  response_minutes: Record<OmPriority, number>;
  resolution_minutes: Record<OmPriority, number>;
  pause_reasons: string[];
  at_risk_pct: number;
  require_skill_match: boolean;
  require_safety_cert: boolean;
  require_runbook_ack: boolean;
  pm_lead_days: number;
  /** AUTO-16 ladder: at after_pct of the resolution target, notify `to` (role code or 'oncall') on `channel`. */
  escalation: { after_pct: number; to: string; channel: string }[];
}

export const OM_OPERATIONS_SEED: OmOperationsSettings = {
  enabled: false,
  response_minutes: { P1: 30, P2: 60, P3: 240, P4: 480 },
  resolution_minutes: { P1: 240, P2: 480, P3: 1440, P4: 4320 },
  pause_reasons: ["waiting_parts", "waiting_access", "waiting_customer", "force_majeure"],
  at_risk_pct: 80,
  require_skill_match: true,
  require_safety_cert: true,
  require_runbook_ack: true,
  pm_lead_days: 7,
  escalation: [],
};

/** P1-P4 map onto the existing corrective_work_orders priority list and the KPI severity words. */
export const OM_PRIORITY_WO: Record<OmPriority, string> = { P1: "Critical", P2: "High", P3: "Medium", P4: "Low" };
export const OM_PRIORITY_SEVERITY: Record<OmPriority, string> = { P1: "critical", P2: "high", P3: "medium", P4: "low" };
export const OM_WORK_TYPE_WO: Record<OmWorkType, string> = { fault: "Corrective", PM: "Preventive", CM: "Corrective", EM: "Emergency" };

const PRIORITIES: OmPriority[] = ["P1", "P2", "P3", "P4"];

export function omOperationsSettings(raw: unknown): OmOperationsSettings {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const minutes = (k: "response_minutes" | "resolution_minutes"): Record<OmPriority, number> => {
    const out = { ...OM_OPERATIONS_SEED[k] };
    const v = o[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const p of PRIORITIES) {
        const n = (v as Record<string, unknown>)[p];
        if (typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 60 * 24 * 365) out[p] = n;
      }
    }
    // Resolution can never be tighter than response for the same priority.
    return out;
  };
  const response = minutes("response_minutes");
  const resolution = minutes("resolution_minutes");
  for (const p of PRIORITIES) if (resolution[p] < response[p]) resolution[p] = response[p];
  const reasons = Array.isArray(o.pause_reasons)
    ? [...new Set(o.pause_reasons.filter((r): r is string => typeof r === "string" && /^[a-z0-9_]{3,40}$/.test(r)))]
    : [];
  const bool = (k: "enabled" | "require_skill_match" | "require_safety_cert" | "require_runbook_ack") =>
    typeof o[k] === "boolean" ? (o[k] as boolean) : OM_OPERATIONS_SEED[k];
  const atRisk = typeof o.at_risk_pct === "number" && o.at_risk_pct >= 1 && o.at_risk_pct <= 99
    ? o.at_risk_pct : OM_OPERATIONS_SEED.at_risk_pct;
  const lead = typeof o.pm_lead_days === "number" && Number.isInteger(o.pm_lead_days) && o.pm_lead_days >= 0 && o.pm_lead_days <= 90
    ? o.pm_lead_days : OM_OPERATIONS_SEED.pm_lead_days;
  return {
    enabled: bool("enabled"), response_minutes: response, resolution_minutes: resolution,
    pause_reasons: reasons.length ? reasons : [...OM_OPERATIONS_SEED.pause_reasons],
    at_risk_pct: atRisk, require_skill_match: bool("require_skill_match"),
    require_safety_cert: bool("require_safety_cert"), require_runbook_ack: bool("require_runbook_ack"),
    pm_lead_days: lead,
    escalation: Array.isArray(o.escalation)
      ? o.escalation.filter((x): x is { after_pct: number; to: string; channel: string } =>
          !!x && typeof x === "object"
          && typeof (x as Record<string, unknown>).after_pct === "number"
          && typeof (x as Record<string, unknown>).to === "string")
        .map((x) => ({ after_pct: x.after_pct, to: x.to,
          channel: typeof x.channel === "string" ? x.channel : "in_app" }))
      : [],
  };
}

export interface OmPause { paused_at: string; resumed_at: string | null; reason_code: string; note: string }

/** Documented pause check: allowed reason + a real note. Undocumented pauses never stop the clock. */
export function pauseErrors(s: OmOperationsSettings, reasonCode: string, note: string): string[] {
  const e: string[] = [];
  if (!s.pause_reasons.includes(reasonCode)) e.push("pause_reason_not_allowed");
  if (note.trim().length < 10) e.push("pause_note_required");
  return e;
}

/** Total paused seconds: closed pauses plus the open pause up to `now`. Invalid spans count 0, never negative. */
export function pausedSeconds(pauses: OmPause[], now: string): number {
  const nowMs = Date.parse(now);
  let total = 0;
  for (const p of pauses) {
    const from = Date.parse(p.paused_at);
    const to = p.resumed_at ? Date.parse(p.resumed_at) : nowMs;
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) total += (to - from) / 1000;
  }
  return Math.floor(total);
}

export interface OmSlaInput {
  priority: OmPriority;
  opened_at: string;
  first_response_at: string | null;
  resolved_at: string | null;
  pauses: OmPause[];
  now: string;
}

export interface OmSlaVerdict {
  response_due_at: string;
  resolution_due_at: string;
  paused_seconds: number;
  response_state: OmSlaState;
  resolution_state: OmSlaState;
  breached: boolean;
}

function milestoneState(
  s: OmOperationsSettings, openedMs: number, targetMin: number, metAt: string | null,
  pausedSec: number, currentlyPaused: boolean, nowMs: number,
): OmSlaState {
  const endMs = metAt ? Date.parse(metAt) : nowMs;
  const effectiveMin = ((endMs - openedMs) / 1000 - pausedSec) / 60;
  if (effectiveMin > targetMin) return "BREACHED";
  if (metAt) return "MET";
  if (currentlyPaused) return "PAUSED";
  if (effectiveMin >= (targetMin * s.at_risk_pct) / 100) return "AT_RISK";
  return "WITHIN";
}

/** The one SLA verdict: deadlines shift by documented paused time; breach is effective time over target. */
export function slaVerdict(s: OmOperationsSettings, i: OmSlaInput): OmSlaVerdict {
  const openedMs = Date.parse(i.opened_at);
  const nowMs = Date.parse(i.now);
  const paused = pausedSeconds(i.pauses, i.now);
  const currentlyPaused = i.pauses.some((p) => !p.resumed_at);
  const response = milestoneState(s, openedMs, s.response_minutes[i.priority], i.first_response_at, paused, currentlyPaused, nowMs);
  const resolution = milestoneState(s, openedMs, s.resolution_minutes[i.priority], i.resolved_at, paused, currentlyPaused, nowMs);
  return {
    response_due_at: new Date(openedMs + (s.response_minutes[i.priority] * 60 + paused) * 1000).toISOString(),
    resolution_due_at: new Date(openedMs + (s.resolution_minutes[i.priority] * 60 + paused) * 1000).toISOString(),
    paused_seconds: paused,
    response_state: response,
    resolution_state: resolution,
    breached: response === "BREACHED" || resolution === "BREACHED",
  };
}

export interface OmCredential { code: string; kind: "skill" | "safety"; expires_at: string | null }

export interface OmDispatchInput {
  required_skills: string[];
  safety_checks: string[];
  runbook_ref: string | null;
  runbook_acknowledged: boolean;
  credentials: OmCredential[];
  now: string;
}

/**
 * Dispatch gate: the assignee must hold every required skill unexpired, a
 * valid safety certificate when the job names safety checks, and must have
 * acknowledged the runbook when the job carries one. Missing evidence blocks
 * dispatch with stable codes; nothing is waived silently.
 */
export function dispatchErrors(s: OmOperationsSettings, i: OmDispatchInput): string[] {
  const e: string[] = [];
  const nowMs = Date.parse(i.now);
  const held = (kind: "skill" | "safety", code: string) =>
    i.credentials.some((c) => c.kind === kind && c.code === code && (!c.expires_at || Date.parse(c.expires_at) > nowMs));
  if (s.require_skill_match) {
    for (const code of i.required_skills) if (!held("skill", code)) e.push(`skill_missing:${code}`);
  }
  if (s.require_safety_cert && i.safety_checks.length > 0 && !i.credentials.some(
    (c) => c.kind === "safety" && (!c.expires_at || Date.parse(c.expires_at) > nowMs),
  )) e.push("safety_cert_missing_or_expired");
  if (s.require_runbook_ack && i.runbook_ref && !i.runbook_acknowledged) e.push("runbook_not_acknowledged");
  return e;
}

/**
 * PM due arithmetic: the first due is the plan's own first_due_at (never
 * recomputed away); each generated occurrence advances by interval_days from
 * the due it satisfied, so the cadence never drifts with generation time.
 */
export function nextPmDue(dueAt: string, intervalDays: number): string {
  const ms = Date.parse(dueAt);
  if (!Number.isFinite(ms) || !Number.isInteger(intervalDays) || intervalDays < 1) return dueAt;
  return new Date(ms + intervalDays * 86_400_000).toISOString();
}

/** A PM occurrence may be generated from lead_days before its due, never earlier. */
export function pmDueGeneratable(s: OmOperationsSettings, dueAt: string, now: string): boolean {
  const due = Date.parse(dueAt);
  const at = Date.parse(now);
  return Number.isFinite(due) && Number.isFinite(at) && at >= due - s.pm_lead_days * 86_400_000;
}

/** AUTO-09: alarm severity -> ticket priority (om.oss_ingestion.severity_priority). */
export const OM_SEVERITY_PRIORITY: Record<string, OmPriority> = {
  critical: "P1", high: "P2", medium: "P3", low: "P4",
};
export function alarmPriority(severity: string, stored?: unknown): OmPriority {
  const map = stored && typeof stored === "object" && !Array.isArray(stored)
    ? (stored as Record<string, unknown>) : {};
  const v = map[severity.trim().toLowerCase()];
  return v === "P1" || v === "P2" || v === "P3" || v === "P4"
    ? v : (OM_SEVERITY_PRIORITY[severity.trim().toLowerCase()] ?? "P3");
}
