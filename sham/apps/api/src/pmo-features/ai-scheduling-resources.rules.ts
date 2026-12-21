/**
 * AI/Ask group A (2026-12-14): AI-09.01 constraint-checked schedule
 * proposals, AI-09.03 resource conflicts, AI-09.05 risk/issue linkage with
 * operations-manager follow-up. Pure deterministic rules, OFF by default.
 * A proposal never silently edits an approved plan; approval is human.
 */
export const AI_SCHEDULING_DEFAULTS = {
  schedule_proposal: { enabled: false }, resource_conflicts: { enabled: false },
  risk_linkage: { enabled: false },
} as const;

export interface ScheduleTask {
  key: string; start: string; end: string; depends_on: string[];
  resource: string; units: number; site?: string;
}
export interface ScheduleConstraints {
  resource_capacity: Record<string, number>;
  non_working_days: string[]; // YYYY-MM-DD
  site_windows?: Record<string, { from: string; to: string }>;
}
/** AI-09.01: every declared constraint is checked; one breach fails. */
export function checkSchedule(tasks: readonly ScheduleTask[], c: ScheduleConstraints): { ok: boolean; violations: string[]; requires_human_approval: true; edits_approved_plan: false } {
  const violations: string[] = [];
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  for (const t of tasks) {
    if (Date.parse(t.end) <= Date.parse(t.start)) violations.push(`${t.key}:end_before_start`);
    for (const dep of t.depends_on) {
      const d = byKey.get(dep);
      if (!d) violations.push(`${t.key}:missing_dependency:${dep}`);
      else if (Date.parse(t.start) < Date.parse(d.end)) violations.push(`${t.key}:starts_before_dependency:${dep}`);
    }
    if (c.non_working_days.includes(t.start.slice(0, 10))) violations.push(`${t.key}:starts_on_non_working_day`);
    const win = t.site ? c.site_windows?.[t.site] : undefined;
    if (win && (Date.parse(t.start) < Date.parse(win.from) || Date.parse(t.end) > Date.parse(win.to))) violations.push(`${t.key}:outside_site_window`);
  }
  for (const [resource, capacity] of Object.entries(c.resource_capacity)) {
    const mine = tasks.filter((t) => t.resource === resource);
    for (const t of mine) {
      const concurrent = mine.filter((o) => Date.parse(o.start) < Date.parse(t.end) && Date.parse(t.start) < Date.parse(o.end));
      const load = concurrent.reduce((s, o) => s + o.units, 0);
      if (load > capacity) { violations.push(`${resource}:over_capacity_at:${t.key}`); break; }
    }
  }
  return { ok: violations.length === 0, violations, requires_human_approval: true, edits_approved_plan: false };
}

/** AI-09.03 resource conflicts: double-booking, overload, missing skill. */
export interface ResourceBooking { resource: string; task: string; start: string; end: string; units: number; skill_required?: string }
export interface ResourceProfile { resource: string; capacity: number; skills: string[] }
export function resourceConflicts(bookings: readonly ResourceBooking[], profiles: readonly ResourceProfile[]): { conflicts: string[]; redistribution: { task: string; from: string; to: string }[] } {
  const conflicts: string[] = []; const redistribution: { task: string; from: string; to: string }[] = [];
  const byRes = new Map(profiles.map((p) => [p.resource, p]));
  for (const b of bookings) {
    const p = byRes.get(b.resource);
    if (!p) { conflicts.push(`${b.task}:unknown_resource:${b.resource}`); continue; }
    if (b.skill_required && !p.skills.includes(b.skill_required)) conflicts.push(`${b.task}:skill_missing:${b.skill_required}`);
    const overlapping = bookings.filter((o) => o.resource === b.resource && Date.parse(o.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(o.end));
    if (overlapping.reduce((s, o) => s + o.units, 0) > p.capacity) {
      conflicts.push(`${b.task}:overload:${b.resource}`);
      const alt = profiles.find((o) => o.resource !== b.resource && (!b.skill_required || o.skills.includes(b.skill_required)));
      if (alt) redistribution.push({ task: b.task, from: b.resource, to: alt.resource });
    }
  }
  return { conflicts: [...new Set(conflicts)], redistribution };
}

/** AI-09.05 risk/issue linked to its records; follow-up is a draft task for
 * the operations manager, created only after human approval. */
export interface RiskLink { risk_key: string; linked: { kind: 'task' | 'contract' | 'site'; id: string }[]; signals: string[] }
export function validateRiskLink(r: RiskLink): string[] {
  const errs: string[] = [];
  if (r.linked.length === 0) errs.push('risk_must_link_to_records');
  if (r.signals.length === 0) errs.push('risk_without_data_signal_not_invented');
  return errs;
}
export function followUpDraft(r: RiskLink, owner: string, due: string): { kind: 'draft_task'; title: string; owner: string; due: string; source_risk: string; requires_approval: true } {
  return { kind: 'draft_task', title: `Follow up risk ${r.risk_key}`, owner, due, source_risk: r.risk_key, requires_approval: true };
}
