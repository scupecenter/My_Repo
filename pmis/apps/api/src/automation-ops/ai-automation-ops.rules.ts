/**
 * AI/Ask group A (2026-12-14): SYS-09 background automation/operations
 * services, AI-05.01 definition, AI-05.02 run modes, AI-05.05 run log +
 * single-automation stop, AI-05.09 progress tracking, AI-05.11 stop report,
 * SURF-01 automation surface, SURF-02 operations-manager surface.
 * Pure deterministic rules, every capability OFF by default. Actions run
 * only through registered tools; high-impact steps stop for approval.
 */
export const AI_AUTOMATION_OPS_DEFAULTS = {
  automation: { enabled: false }, operations_manager: { enabled: false },
  automation_surface: { enabled: false }, operations_surface: { enabled: false },
} as const;

/** SYS-09: background services run without an open UI, each independently
 * switchable so stopping one never stops the others. */
export const BACKGROUND_SERVICES = [
  { key: 'automation_engine', runs_without_ui: true, trigger_kinds: ['event', 'schedule', 'threshold', 'absence'] },
  { key: 'operations_manager', runs_without_ui: true, trigger_kinds: ['goal_request'] },
] as const;
export function serviceMayRun(enabled: Record<string, boolean>, key: string): boolean {
  return enabled[key] === true;
}

/** AI-05.01 definition. */
export type TriggerKind = 'event' | 'schedule' | 'threshold' | 'absence';
export type RunMode = 'dry_run' | 'approval_each_time' | 'automatic_within_limits';
export interface AutomationDef {
  key: string; version: number; owner: string; scope: string;
  trigger: { kind: TriggerKind; detail: string };
  conditions: string[]; tool_keys: string[]; mode: RunMode;
  limits: { max_actions_per_day: number; max_records_per_run: number };
  enabled: boolean;
}
export function validateAutomationDef(d: AutomationDef, registeredTools: readonly string[]): string[] {
  const errs: string[] = [];
  if (!/^[a-z][a-z0-9_.]{2,79}$/.test(d.key)) errs.push('key_format');
  if (!d.owner) errs.push('owner_required');
  if (!d.scope) errs.push('scope_required');
  if (!d.trigger.detail) errs.push('trigger_detail_required');
  if (d.tool_keys.length === 0) errs.push('actions_via_registered_tools_only');
  for (const t of d.tool_keys) if (!registeredTools.includes(t)) errs.push(`unregistered_tool:${t}`);
  if (d.limits.max_actions_per_day < 1 || d.limits.max_records_per_run < 1) errs.push('limits_required');
  return errs;
}

/** AI-05.02 graded modes: promotion needs a documented approval, demotion is free. */
const MODE_RANK: Record<RunMode, number> = { dry_run: 0, approval_each_time: 1, automatic_within_limits: 2 };
export function modeTransition(from: RunMode, to: RunMode, approval?: { approved_by: string; note: string }): { ok: boolean; reason: string } {
  if (MODE_RANK[to] <= MODE_RANK[from]) return { ok: true, reason: 'demotion_or_same' };
  if (!approval?.approved_by || !approval.note.trim()) return { ok: false, reason: 'promotion_requires_documented_approval' };
  return { ok: true, reason: 'approved_promotion' };
}
export function planRun(d: AutomationDef, highImpact: boolean): { execute: boolean; simulate_only: boolean; needs_approval: boolean } {
  if (!d.enabled) return { execute: false, simulate_only: false, needs_approval: false };
  if (d.mode === 'dry_run') return { execute: false, simulate_only: true, needs_approval: false };
  if (d.mode === 'approval_each_time' || highImpact) return { execute: false, simulate_only: false, needs_approval: true };
  return { execute: true, simulate_only: false, needs_approval: false };
}

/** AI-05.05 run log + stop exactly one automation. */
export interface AutomationRun {
  automation_key: string; started_at: string; trigger_detail: string;
  read_record_ids: string[]; decision: string; actions: string[];
  results: string[]; errors: string[]; idempotency_key: string;
}
export function validateRunLog(r: AutomationRun): string[] {
  const errs: string[] = [];
  if (!r.idempotency_key) errs.push('idempotency_key_required');
  if (!r.decision) errs.push('decision_required');
  if (r.actions.length !== r.results.length + r.errors.length) errs.push('every_action_needs_result_or_error');
  return errs;
}
export function stopAutomation(defs: readonly AutomationDef[], key: string): AutomationDef[] {
  return defs.map((d) => (d.key === key ? { ...d, enabled: false } : d));
}

/** AI-05.09 progress vs plan + AI-05.11 stop report. */
export interface PlanTask { key: string; title: string; owner: string; due: string; depends_on: string[]; state: 'pending' | 'done' | 'blocked'; blocked_reason?: string; evidence_ids: string[] }
export function progressReport(tasks: readonly PlanTask[], nowIso: string): { done: string[]; overdue: string[]; blocked: { key: string; reason: string }[]; percent_done: number; needs_replan: boolean } {
  const done = tasks.filter((t) => t.state === 'done').map((t) => t.key);
  const overdue = tasks.filter((t) => t.state !== 'done' && Date.parse(t.due) < Date.parse(nowIso)).map((t) => t.key);
  const blocked = tasks.filter((t) => t.state === 'blocked').map((t) => ({ key: t.key, reason: t.blocked_reason ?? 'unspecified' }));
  return {
    done, overdue, blocked,
    percent_done: tasks.length === 0 ? 0 : Math.round((done.length / tasks.length) * 100),
    needs_replan: overdue.length > 0 || blocked.length > 0,
  };
}
export function stopOperationsTask(tasks: readonly PlanTask[]): { executed: string[]; not_executed: string[]; needs_rollback_review: string[] } {
  return {
    executed: tasks.filter((t) => t.state === 'done').map((t) => t.key),
    not_executed: tasks.filter((t) => t.state !== 'done').map((t) => t.key),
    needs_rollback_review: tasks.filter((t) => t.state === 'done' && t.evidence_ids.length === 0).map((t) => t.key),
  };
}

/** SURF-01 / SURF-02 full surfaces (not a run button): capability manifests
 * gated by their own permissions, hidden without them. */
export const AUTOMATION_SURFACE = {
  key: 'automation', permission: 'automation.manage', default_enabled: false,
  actions: ['list', 'search', 'create', 'edit', 'simulate', 'versions', 'activate', 'stop', 'runs', 'dlq', 'owner', 'limits'],
} as const;
export const OPERATIONS_SURFACE = {
  key: 'operations_manager', permission: 'operations.manage', default_enabled: false,
  actions: ['goals', 'plans', 'tasks', 'dependencies', 'approval_points', 'progress', 'escalation', 'stop', 'closure_report'],
} as const;
export function surfaceVisible(surface: { permission: string; default_enabled: boolean }, enabled: boolean, permissions: readonly string[]): boolean {
  return enabled && permissions.includes(surface.permission);
}
