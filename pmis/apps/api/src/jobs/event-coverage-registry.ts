/**
 * Event Coverage Registry (migration 99965): every core unit and the events
 * it emits through the one intake `automation_emit_event` into the
 * transactional Outbox (`automation_event_outbox`). This is the TypeScript
 * mirror of the seeded `automation_event_coverage_registry` table; the
 * event-coverage test asserts the two agree exactly, that every
 * coverage_trigger unit really has its trigger installed, and that a real
 * core write lands an Outbox row. Units with an existing door keep that
 * door; units that had no emitter emit from the coverage trigger on their
 * core table, in the same transaction as the core write. Activation is the
 * existing automation.orchestration settings (master, event_intake, outbox,
 * batch, attempts, retry minutes; OFF by default) — no code after.
 */
export interface EventCoverageUnit {
  unit: string;
  source: string;
  events: string[];
  emitterKind: 'existing_door' | 'coverage_trigger';
  emitterRef: string;
  tableName: string | null;
  sortOrder: number;
}

export const EVENT_COVERAGE_REGISTRY: EventCoverageUnit[] = [
  { unit: 'pmo', source: 'pmo', events: ['pmo.gate_decided', 'project.changed', 'portfolio.changed', 'programme.changed', 'plc.stage_transitioned', 'pmo.deleted'], emitterKind: 'existing_door', emitterRef: 'pmo doors (9643/9690/9795/12085) + plc-event-contract', tableName: null, sortOrder: 10 },
  { unit: 'approval', source: 'approval', events: ['approval.changed', 'approval.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on approval_decisions', tableName: 'approval_decisions', sortOrder: 20 },
  { unit: 'task', source: 'task', events: ['task.changed', 'task.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on task_instances', tableName: 'task_instances', sortOrder: 30 },
  { unit: 'register', source: 'register', events: ['created', 'updated', 'deleted', 'approved', 'voided', 'submitted', 'rejected', 'triaged', 'field_changed'], emitterKind: 'existing_door', emitterRef: 'register_records source-write trigger (12415)', tableName: null, sortOrder: 40 },
  { unit: 'finance', source: 'finance', events: ['finance.changed', 'finance.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on pmo_ledger_entries', tableName: 'pmo_ledger_entries', sortOrder: 50 },
  { unit: 'integration', source: 'integration', events: ['integration.changed', 'integration.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on integration_runs', tableName: 'integration_runs', sortOrder: 60 },
  { unit: 'notification', source: 'notification', events: ['notification.created', 'notification.changed', 'notification.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on notifications; legacy channel_failed emits as notifications (4038)', tableName: 'notifications', sortOrder: 70 },
  { unit: 'report', source: 'report', events: ['report.changed', 'report.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on pmo_report_runs', tableName: 'pmo_report_runs', sortOrder: 80 },
  { unit: 'document', source: 'document', events: ['document.changed', 'document.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on document_engine_jobs', tableName: 'document_engine_jobs', sortOrder: 90 },
  { unit: 'calendar', source: 'calendar', events: ['calendar.changed', 'calendar.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on connect_meetings', tableName: 'connect_meetings', sortOrder: 100 },
  { unit: 'settings', source: 'settings', events: ['settings_changed'], emitterKind: 'existing_door', emitterRef: 'settings engine door (4297/9640)', tableName: null, sortOrder: 110 },
  // car_dispatcher and financial_advances are register_records registers:
  // the 'register' unit above emits for them with register_key in the subject.
  // daily_plan is not a register (own daily_plans/daily_plan_rows tables;
  // every row/lock change touches the header version), so it needs its unit.
  { unit: 'daily_plan', source: 'daily_plan', events: ['daily_plan.changed', 'daily_plan.deleted'], emitterKind: 'coverage_trigger', emitterRef: 'trigger on daily_plans', tableName: 'daily_plans', sortOrder: 120 },
];

/** LINK-09: the one event registry (source,event,label_en,label_ar,
 * subject_fields). The database table automation_event_registry is seeded
 * from exactly these pairs plus discovery over function bodies; the
 * catalogue Source/Event selects and save validation read that table, so
 * offered names and emitted names cannot drift. */
export interface AutomationEventDef {
  source: string; event: string; label_en: string; label_ar: string; subject_fields: string[];
}
export const EVENT_REGISTRY: AutomationEventDef[] = [
  { source: "pmo", event: "pmo.gate_decided", label_en: "pmo pmo gate decided", label_ar: "مكتب إدارة المشاريع — pmo gate decided", subject_fields: ["project_id", "portfolio_id", "programme_id", "decision_id"] },
  { source: "pmo", event: "project.changed", label_en: "pmo project changed", label_ar: "مكتب إدارة المشاريع — project changed", subject_fields: ["project_id", "portfolio_id", "programme_id", "decision_id"] },
  { source: "pmo", event: "portfolio.changed", label_en: "pmo portfolio changed", label_ar: "مكتب إدارة المشاريع — portfolio changed", subject_fields: ["project_id", "portfolio_id", "programme_id", "decision_id"] },
  { source: "pmo", event: "programme.changed", label_en: "pmo programme changed", label_ar: "مكتب إدارة المشاريع — programme changed", subject_fields: ["project_id", "portfolio_id", "programme_id", "decision_id"] },
  { source: "pmo", event: "plc.stage_transitioned", label_en: "pmo plc stage transitioned", label_ar: "مكتب إدارة المشاريع — plc stage transitioned", subject_fields: ["project_id", "portfolio_id", "programme_id", "decision_id"] },
  { source: "pmo", event: "pmo.deleted", label_en: "pmo pmo deleted", label_ar: "مكتب إدارة المشاريع — pmo deleted", subject_fields: ["project_id", "portfolio_id", "programme_id", "decision_id"] },
  { source: "pmo", event: "demand_accepted", label_en: "pmo demand accepted", label_ar: "مكتب إدارة المشاريع — demand accepted", subject_fields: ["project_id", "portfolio_id", "programme_id", "decision_id"] },
  { source: "approval", event: "approval.changed", label_en: "approval approval changed", label_ar: "الاعتماد — approval changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "approval", event: "approval.deleted", label_en: "approval approval deleted", label_ar: "الاعتماد — approval deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "task", event: "task.changed", label_en: "task task changed", label_ar: "المهمة — task changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "task", event: "task.deleted", label_en: "task task deleted", label_ar: "المهمة — task deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "register", event: "created", label_en: "register created", label_ar: "السجل — created", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "updated", label_en: "register updated", label_ar: "السجل — updated", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "deleted", label_en: "register deleted", label_ar: "السجل — deleted", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "approved", label_en: "register approved", label_ar: "السجل — approved", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "voided", label_en: "register voided", label_ar: "السجل — voided", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "submitted", label_en: "register submitted", label_ar: "السجل — submitted", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "rejected", label_en: "register rejected", label_ar: "السجل — rejected", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "triaged", label_en: "register triaged", label_ar: "السجل — triaged", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "register", event: "field_changed", label_en: "register field changed", label_ar: "السجل — field changed", subject_fields: ["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"] },
  { source: "finance", event: "finance.changed", label_en: "finance finance changed", label_ar: "المالية — finance changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "finance", event: "finance.deleted", label_en: "finance finance deleted", label_ar: "المالية — finance deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "integration", event: "integration.changed", label_en: "integration integration changed", label_ar: "التكامل — integration changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "integration", event: "integration.deleted", label_en: "integration integration deleted", label_ar: "التكامل — integration deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "notification", event: "notification.created", label_en: "notification notification created", label_ar: "الإشعار — notification created", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "notification", event: "notification.changed", label_en: "notification notification changed", label_ar: "الإشعار — notification changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "notification", event: "notification.deleted", label_en: "notification notification deleted", label_ar: "الإشعار — notification deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "report", event: "report.changed", label_en: "report report changed", label_ar: "التقرير — report changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "report", event: "report.deleted", label_en: "report report deleted", label_ar: "التقرير — report deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "document", event: "document.changed", label_en: "document document changed", label_ar: "المستند — document changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "document", event: "document.deleted", label_en: "document document deleted", label_ar: "المستند — document deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "calendar", event: "calendar.changed", label_en: "calendar calendar changed", label_ar: "التقويم — calendar changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "calendar", event: "calendar.deleted", label_en: "calendar calendar deleted", label_ar: "التقويم — calendar deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "settings", event: "settings_changed", label_en: "settings settings changed", label_ar: "الإعدادات — settings changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "daily_plan", event: "daily_plan.changed", label_en: "daily plan daily plan changed", label_ar: "الخطة اليومية — daily plan changed", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "daily_plan", event: "daily_plan.deleted", label_en: "daily plan daily plan deleted", label_ar: "الخطة اليومية — daily plan deleted", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "methodology", event: "linkage_settings_updated", label_en: "methodology linkage settings updated", label_ar: "المنهجية — linkage settings updated", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "ceremony_linked", label_en: "methodology ceremony linked", label_ar: "المنهجية — ceremony linked", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "ceremony_output_proposed", label_en: "methodology ceremony output proposed", label_ar: "المنهجية — ceremony output proposed", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "ceremony_output_confirmed", label_en: "methodology ceremony output confirmed", label_ar: "المنهجية — ceremony output confirmed", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "ceremony_output_converted", label_en: "methodology ceremony output converted", label_ar: "المنهجية — ceremony output converted", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "custody_transfer_created", label_en: "methodology custody transfer created", label_ar: "المنهجية — custody transfer created", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "custody_transfer_accepted", label_en: "methodology custody transfer accepted", label_ar: "المنهجية — custody transfer accepted", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "wip_exceeded", label_en: "methodology wip exceeded", label_ar: "المنهجية — wip exceeded", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "item_aging", label_en: "methodology item aging", label_ar: "المنهجية — item aging", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "sprint_ending", label_en: "methodology sprint ending", label_ar: "المنهجية — sprint ending", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "gate_output_due", label_en: "methodology gate output due", label_ar: "المنهجية — gate output due", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "handover_due", label_en: "methodology handover due", label_ar: "المنهجية — handover due", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "hybrid_tolerance_exceeded", label_en: "methodology hybrid tolerance exceeded", label_ar: "المنهجية — hybrid tolerance exceeded", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "sla_breached", label_en: "methodology sla breached", label_ar: "المنهجية — sla breached", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.settings_updated", label_en: "methodology methodology settings updated", label_ar: "المنهجية — methodology settings updated", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.project_updated", label_en: "methodology methodology project updated", label_ar: "المنهجية — methodology project updated", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.wip_exceeded", label_en: "methodology methodology wip exceeded", label_ar: "المنهجية — methodology wip exceeded", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.sprint_closed", label_en: "methodology methodology sprint closed", label_ar: "المنهجية — methodology sprint closed", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "governance", event: "governance.policy_updated", label_en: "governance governance policy updated", label_ar: "الحوكمة — governance policy updated", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "scheduler", event: "loop_failed", label_en: "scheduler loop failed", label_ar: "المجدول — loop failed", subject_fields: ["code", "error"] },
  { source: "link_trigger", event: "proposal_applied", label_en: "link trigger proposal applied", label_ar: "محفز الروابط — proposal applied", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "link_rules", event: "link_rule_approval", label_en: "link rules link rule approval", label_ar: "قواعد الروابط — link rule approval", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "methodology", event: "handover_batch_planned", label_en: "methodology handover batch planned", label_ar: "المنهجية — handover batch planned", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "handover_batch_ready", label_en: "methodology handover batch ready", label_ar: "المنهجية — handover batch ready", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "handover_batch_accepted", label_en: "methodology handover batch accepted", label_ar: "المنهجية — handover batch accepted", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "handover_batch_handed_over", label_en: "methodology handover batch handed over", label_ar: "المنهجية — handover batch handed over", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "handover_batch_rejected", label_en: "methodology handover batch rejected", label_ar: "المنهجية — handover batch rejected", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.release_planned", label_en: "methodology methodology release planned", label_ar: "المنهجية — methodology release planned", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.release_ready", label_en: "methodology methodology release ready", label_ar: "المنهجية — methodology release ready", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.release_released", label_en: "methodology methodology release released", label_ar: "المنهجية — methodology release released", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.release_handed_over", label_en: "methodology methodology release handed over", label_ar: "المنهجية — methodology release handed over", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "methodology", event: "methodology.release_cancelled", label_en: "methodology methodology release cancelled", label_ar: "المنهجية — methodology release cancelled", subject_fields: ["project_id", "ceremony_id", "handover_batch_id", "sprint_id"] },
  { source: "qr_labels", event: "qr_label_created", label_en: "qr labels qr label created", label_ar: "ملصقات QR — qr label created", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "qr_labels", event: "qr_label_rotated", label_en: "qr labels qr label rotated", label_ar: "ملصقات QR — qr label rotated", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "qr_labels", event: "qr_label_revoked", label_en: "qr labels qr label revoked", label_ar: "ملصقات QR — qr label revoked", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "qr_labels", event: "qr_scan_denied", label_en: "qr labels qr scan denied", label_ar: "ملصقات QR — qr scan denied", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "qr_labels", event: "qr_scanned", label_en: "qr labels qr scanned", label_ar: "ملصقات QR — qr scanned", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.created", label_en: "what if what if created", label_ar: "ماذا لو — what if created", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.updated", label_en: "what if what if updated", label_ar: "ماذا لو — what if updated", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.simulated", label_en: "what if what if simulated", label_ar: "ماذا لو — what if simulated", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.approved", label_en: "what if what if approved", label_ar: "ماذا لو — what if approved", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.rejected", label_en: "what if what if rejected", label_ar: "ماذا لو — what if rejected", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.rejected_stale", label_en: "what if what if rejected stale", label_ar: "ماذا لو — what if rejected stale", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.applied", label_en: "what if what if applied", label_ar: "ماذا لو — what if applied", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.archived", label_en: "what if what if archived", label_ar: "ماذا لو — what if archived", subject_fields: ["subject_id", "record_id", "project_id"] },
  { source: "what_if", event: "what_if.hidden", label_en: "what if what if hidden", label_ar: "ماذا لو — what if hidden", subject_fields: ["subject_id", "record_id", "project_id"] },
];
export const EVENT_ALIASES: { source: string; event: string; alias_of: string }[] = [
  { source: "register", event: "register.created", alias_of: "created" },
  { source: "register", event: "register.updated", alias_of: "updated" },
  { source: "register", event: "register.deleted", alias_of: "deleted" },
  { source: "register", event: "returned", alias_of: "rejected" },
];
export const RECORD_EVENTS = ['created', 'updated', 'deleted', 'approved', 'voided',
  'submitted', 'rejected', 'triaged', 'field_changed'] as const;
/** Canonical event for a pair, resolving aliases; null when unknown. */
export function canonicalEvent(source: string, event: string): string | null {
  const alias = EVENT_ALIASES.find((a) => a.source === source && a.event === event);
  if (alias) return alias.alias_of;
  return EVENT_REGISTRY.some((e) => e.source === source && e.event === event) ? event : null;
}
export function isKnownEventPair(source: string, event: string): boolean {
  return canonicalEvent(source, event) !== null;
}

/** The engine sources the automation catalogue offers: exactly the registry. */
export const EVENT_COVERAGE_SOURCES: string[] = EVENT_COVERAGE_REGISTRY.map((u) => u.source);

/** Four responding engines, one deterministic order. Lower runs first; a later engine never overwrites an earlier proposal. */
export const AUTOMATION_ENGINE_PRIORITY = [
  { engine: 'link_triggers', priority: 10, writes: 'proposal_only' },
  { engine: 'derive_rules', priority: 20, writes: 'derived_value' },
  { engine: 'automation_flows', priority: 30, writes: 'action' },
  { engine: 'alert_rules', priority: 40, writes: 'notification' },
] as const;
type AutomationEngine = typeof AUTOMATION_ENGINE_PRIORITY[number]['engine'];
export interface EngineReaction { engine: AutomationEngine; target: string; field?: string | null; value?: unknown; refId: string }
export interface EngineConflictSettings { masterEnabled?: boolean; enabled?: Partial<Record<AutomationEngine, boolean>>; priority?: Partial<Record<AutomationEngine, number>> }
export interface EngineConflictAudit { refId: string; engine: AutomationEngine; target: string; field: string | null; decision: 'accepted' | 'suppressed'; reason: 'priority' | 'conflict' | 'duplicate' | 'disabled'; winnerRefId: string | null }
/**
 * One deterministic conflict resolution for reactions of the four engines to
 * the same event, wired into the daily dispatch order (jobs.service runs the
 * engine steps in AUTOMATION_ENGINE_PRIORITY order) and the Control Tower
 * read model. Settings may disable an engine or reprioritise it; a disabled
 * engine's reactions are suppressed, never executed. Data-writing reactions
 * claim target+field once (highest priority wins, loser audited); exact
 * duplicates (same engine, target, field and value) are echo-suppressed so a
 * trigger loop or a repeated notification cannot fire twice.
 */
export function resolveEngineConflicts(
  reactions: EngineReaction[],
  settings: EngineConflictSettings = {},
): { accepted: EngineReaction[]; suppressed: EngineReaction[]; audit: EngineConflictAudit[] } {
  const order = new Map(AUTOMATION_ENGINE_PRIORITY.map((e) => [e.engine, settings.priority?.[e.engine] ?? e.priority]));
  const canonical = new Map(AUTOMATION_ENGINE_PRIORITY.map((e, i) => [e.engine, i]));
  const sorted = [...reactions].sort((a, b) => (order.get(a.engine)! - order.get(b.engine)!)
    || (canonical.get(a.engine)! - canonical.get(b.engine)!) || a.refId.localeCompare(b.refId));
  const claimed = new Map<string, string>();
  const seen = new Set<string>();
  const accepted: EngineReaction[] = []; const suppressed: EngineReaction[] = []; const audit: EngineConflictAudit[] = [];
  for (const r of sorted) {
    const field = r.field ?? null;
    const base = { refId: r.refId, engine: r.engine, target: r.target, field };
    if (settings.masterEnabled === false || settings.enabled?.[r.engine] === false) {
      suppressed.push(r); audit.push({ ...base, decision: 'suppressed', reason: 'disabled', winnerRefId: null }); continue;
    }
    const dupeKey = `${r.engine}|${r.target}|${field ?? ''}|${JSON.stringify(r.value ?? null)}`;
    if (seen.has(dupeKey)) {
      suppressed.push(r); audit.push({ ...base, decision: 'suppressed', reason: 'duplicate', winnerRefId: null }); continue;
    }
    seen.add(dupeKey);
    const key = `${r.target}|${field ?? ''}`;
    // Notifications do not claim a data field; every data-writing reaction claims target+field once.
    if (r.engine !== 'alert_rules' && claimed.has(key)) {
      suppressed.push(r); audit.push({ ...base, decision: 'suppressed', reason: 'conflict', winnerRefId: claimed.get(key)! });
    } else {
      accepted.push(r);
      if (r.engine !== 'alert_rules') claimed.set(key, r.refId);
      audit.push({ ...base, decision: 'accepted', reason: 'priority', winnerRefId: null });
    }
  }
  return { accepted, suppressed, audit };
}

/**
 * Parse the tower settings JSON (automation_tower_cfg) into resolver
 * settings. Unknown engines and malformed values are dropped, never
 * trusted: a broken settings row falls back to the canonical order with
 * every engine enabled, exactly the tower defaults.
 */
export function parseEngineConflictSettings(raw: unknown): EngineConflictSettings {
  const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  // The tower master switch: off suppresses every engine, exactly as the
  // per-engine switch suppresses one. Absent/malformed keeps the default on.
  const master = typeof root.enabled === 'boolean' ? { masterEnabled: root.enabled } : {};
  const engines = root.engines as Record<string, unknown> | null;
  if (!engines || typeof engines !== 'object') return master;
  const enabled: Partial<Record<AutomationEngine, boolean>> = {};
  const priority: Partial<Record<AutomationEngine, number>> = {};
  for (const e of AUTOMATION_ENGINE_PRIORITY) {
    const v = engines[e.engine];
    if (!v || typeof v !== 'object') continue;
    const s = v as Record<string, unknown>;
    if (typeof s.enabled === 'boolean') enabled[e.engine] = s.enabled;
    if (typeof s.priority === 'number' && Number.isFinite(s.priority)) {
      priority[e.engine] = Math.min(999, Math.max(1, Math.trunc(s.priority)));
    }
  }
  return { ...master, enabled, priority };
}

/**
 * The daily dispatch plan (item 29 runtime wiring): one reaction per
 * engine step, resolved by resolveEngineConflicts under the live tower
 * settings. Each engine claims its own dispatch target, so no engine
 * suppresses another's step; a settings-disabled engine is suppressed
 * (audited, never executed) and a settings reprioritisation reorders the
 * steps. JobsService executes `order` exactly and audits `suppressed`.
 */
export function engineDispatchPlan(settings: EngineConflictSettings = {}) {
  const resolved = resolveEngineConflicts(
    AUTOMATION_ENGINE_PRIORITY.map((e) => ({
      engine: e.engine, target: `engine:${e.engine}`, field: 'daily_dispatch',
      value: e.writes, refId: `daily:${e.engine}`,
    })), settings);
  return {
    order: resolved.accepted.map((r) => r.engine),
    suppressed: resolved.suppressed.map((r) => r.engine),
    audit: resolved.audit,
  };
}

/**
 * The live conflict policy under the tower settings: the canonical order as
 * reprioritised/disabled in settings, plus the deterministic resolution of
 * one competing reaction per engine on the same target+field. The Control
 * Tower overview serves this so an admin sees exactly which engine wins a
 * conflict before any write or notification, with the audit decision for
 * every loser. Same resolver the dispatch order follows; no second policy.
 */
export function engineConflictPolicy(settings: EngineConflictSettings = {}) {
  const order = AUTOMATION_ENGINE_PRIORITY
    .map((e, i) => ({ engine: e.engine, writes: e.writes, canonical: i,
      priority: settings.priority?.[e.engine] ?? e.priority,
      enabled: settings.masterEnabled !== false && settings.enabled?.[e.engine] !== false }))
    .sort((a, b) => a.priority - b.priority || a.canonical - b.canonical)
    .map(({ canonical: _canonical, ...e }) => e);
  const preview = resolveEngineConflicts(
    AUTOMATION_ENGINE_PRIORITY.map((e) => ({ engine: e.engine, target: '*', field: '*', value: e.writes, refId: e.engine })),
    settings);
  return {
    order,
    accepted: preview.accepted.map((r) => r.engine),
    suppressed: preview.suppressed.map((r) => r.engine),
    audit: preview.audit,
  };
}
