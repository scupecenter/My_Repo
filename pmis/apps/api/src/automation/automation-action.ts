/**
 * Automation rule builder (decision 4, item 3): the seam between the builder and the mechanisms that already exist. The builder owns the rule (when X),
 * the dry-run and the log. Each action (notify, set a field, create a task, propose a version) is an adapter over the existing code that does it today
 * (alert rules, derive and close-fill rules, task creation, cross-module link triggers). No adapter writes by itself: `plan` says what it would do, `apply`
 * does it through the existing service, so the same plan is what a dry run shows and what a live run performs.
 * This file imports nothing from those mechanisms, so it can land before them; the adapters are registered where they live.
 */

/** What happened to a record: the "X" of "when X". */
export interface AutomationEvent {
  /** the register or entity the change happened in */
  register_key: string;
  record_id: string;
  kind: 'state_changed' | 'field_changed' | 'created' | 'idle';
  /** the record before and after the change (data fields by code); `before` is empty for a new record */
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/** The condition: all clauses must hold (a rule that needs "any" is two rules). A field of the record, or `state`. */
export interface AutomationClause { field: string; op: 'eq' | 'ne' | 'in' | 'gt' | 'lt' | 'filled' | 'empty' | 'changed'; value?: unknown }

export type AutomationActionKind = 'notify' | 'set_field' | 'create_task' | 'propose_version' | 'assign' | 'transition' | 'create_record' | 'webhook';

export interface AutomationRule {
  id: string;
  code: string;
  enabled: boolean;
  register_key: string;
  on: AutomationEvent['kind'];
  when: AutomationClause[];
  actions: { kind: AutomationActionKind; params: Record<string, unknown> }[];
  /** Optional scope: only run for this region / role code when set (checked again in the database). */
  scope_region_id?: number | null;
  scope_role?: string | null;
}

/** One thing an action would do. `summary` is the sentence shown in the dry run and in the log; `effect` is the opaque payload `apply` takes back. */
export interface PlannedEffect { kind: AutomationActionKind; summary: string; effect: unknown }
export interface AppliedEffect { kind: AutomationActionKind; summary: string; ok: boolean; error?: string }

export interface AutomationAction {
  kind: AutomationActionKind;
  /** The errors in the params of a rule being saved, as `{ path, code }`; empty when valid. */
  validate(params: Record<string, unknown>): { path: string; code: string }[];
  /** What this action would do for the event. Pure: reads, never writes. An empty list means nothing to do (for example the field already holds the value). */
  plan(params: Record<string, unknown>, ev: AutomationEvent): Promise<PlannedEffect[]>;
  /** Does one planned effect through the existing service, under the caller's own rights and audit. */
  apply(effect: PlannedEffect): Promise<void>;
}

/** The log of a run, kept per rule and event (dry runs included, marked as such). */
export interface AutomationLogEntry {
  rule_id: string;
  record_id: string;
  dry_run: boolean;
  matched: boolean;
  effects: AppliedEffect[];
  at: string;
}
export interface AutomationLogSink { write(e: AutomationLogEntry): Promise<void> }
