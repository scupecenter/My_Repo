/**
 * Unified Event/Queue contract (one owner): every channel — automation,
 * notification, mail, integration, backup, attachment — enqueues into the
 * single `automation_event_outbox` table through `queue_enqueue` (SQL
 * migration, engines unification). This module is the TypeScript mirror of
 * that contract: canonical dotted event names, occurrence dedupe, and the
 * exponential-backoff-with-jitter schedule the drain applies. No parallel
 * queue, no second dedupe store.
 */

/** Channels that share the one outbox. A new channel is a value, not a table. */
export const QUEUE_CHANNELS = ['automation', 'notification', 'mail', 'integration', 'backup', 'attachment'] as const;
export type QueueChannel = (typeof QUEUE_CHANNELS)[number];

/** Terminal/non-terminal outcomes of one outbox row. `dead` is the DLQ. */
export const QUEUE_OUTCOMES = ['pending', 'processing', 'done', 'no_listener', 'suppressed', 'dead'] as const;
export type QueueOutcome = (typeof QUEUE_OUTCOMES)[number];

const DOTTED = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const LEGACY = /^[a-z][a-z0-9_]{1,60}$/;

/** Legacy underscore names that already shipped, mapped to canonical dotted. */
const LEGACY_EVENT_MAP: Record<string, string> = {
  change_control_approved: 'change_control.approved',
  gate_decided: 'pmo.gate_decided',
  demand_accepted: 'pmo.demand_accepted',
  approval_changed: 'approval.changed',
  task_changed: 'task.changed',
  finance_changed: 'finance.changed',
  integration_changed: 'integration.changed',
  notification_created: 'notification.created',
  report_changed: 'report.changed',
  document_changed: 'document.changed',
  calendar_changed: 'calendar.changed',
  daily_plan_changed: 'daily_plan.changed',
  project_changed: 'project.changed',
  portfolio_changed: 'portfolio.changed',
  programme_changed: 'programme.changed',
  plc_stage_transitioned: 'plc.stage_transitioned',
};

/**
 * Canonical event name: dotted, lowercase. A dotted name passes unchanged
 * (this is what the old `^[a-z][a-z0-9_]{1,60}$` validation wrongly
 * rejected for `change_control.approved` / `what_if.*`); a known legacy
 * underscore name maps to its dotted form; `what_if_<x>` maps to
 * `what_if.<x>`; anything else is refused (null), never silently mangled.
 */
export function normalizeEventName(raw: string): string | null {
  const name = (raw ?? '').trim().toLowerCase();
  // settings_changed is the one canonical settings event: stored flow kind,
  // dispatch matcher and trigger emit all carry it, so it never renames.
  if (name === 'settings_changed' || name === 'settings.changed') return 'settings_changed';
  if (DOTTED.test(name)) return name;
  if (!LEGACY.test(name)) return null;
  if (LEGACY_EVENT_MAP[name]) return LEGACY_EVENT_MAP[name];
  if (name.startsWith('what_if_')) return `what_if.${name.slice('what_if_'.length)}`;
  return null;
}

/**
 * Occurrence dedupe key. Identity is the occurrence, not the row content:
 * the same state returning later is a NEW occurrence (op + occurrence id
 * are part of the key), while the same occurrence emitted by two layers
 * (same occurrence id) collapses to one row. Never md5(whole row) alone.
 */
export function dedupeKey(parts: { channel: QueueChannel; event: string; subjectId: string; op: string; occurrenceId: string }): string {
  const event = normalizeEventName(parts.event);
  if (!event) throw new Error(`invalid event name: ${parts.event}`);
  const clean = (s: string) => s.trim().replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80);
  return [parts.channel, event, clean(parts.subjectId), clean(parts.op.toLowerCase()), clean(parts.occurrenceId)].join(':').slice(0, 240);
}

/**
 * Exponential backoff with full jitter, capped: delay in
 * [0, min(cap, base * 2^attempt)] seconds. `rand` is injected so the
 * schedule is unit-testable; production passes Math.random.
 */
export function backoffSeconds(attempt: number, baseSeconds: number, capSeconds: number, rand: () => number = Math.random): number {
  if (!(baseSeconds > 0) || !(capSeconds > 0) || !(attempt >= 0)) throw new Error('backoff: attempt>=0, base/cap>0');
  const a = Math.floor(attempt);
  const ceiling = Math.min(capSeconds, baseSeconds * 2 ** a);
  return Math.floor(rand() * ceiling);
}

/** Outcome of one dispatch attempt, mirroring the SQL drain exactly. */
export function classifyOutcome(input: { listeners: number; errors: number; attempts: number; maxAttempts: number }): QueueOutcome {
  if (input.errors === 0) return input.listeners === 0 ? 'no_listener' : 'done';
  return input.attempts + 1 >= input.maxAttempts ? 'dead' : 'pending';
}
