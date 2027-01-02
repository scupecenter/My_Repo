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
  { unit: 'register', source: 'register', events: ['register.created', 'register.updated', 'register.deleted'], emitterKind: 'existing_door', emitterRef: 'register_records source-write trigger (12415)', tableName: null, sortOrder: 40 },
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
  // REL-06: every O&M outbox source/event, exact names, existing doors.
  { unit: 'om_operations', source: 'om_operations', events: ['sla_breached', 'sla_reopened', 'sla_at_risk'], emitterKind: 'existing_door', emitterRef: 'om_ops_sla_sweep + om_ops_ticket_transition doors (999724/12820)', tableName: null, sortOrder: 130 },
  { unit: 'om_oss', source: 'om_oss', events: ['alarm_ingested', 'alarm_critical', 'alarm_restored'], emitterKind: 'existing_door', emitterRef: 'om_oss_alarm_ingest door (999751/12840/12890)', tableName: null, sortOrder: 140 },
  { unit: 'om_energy', source: 'om_energy', events: ['reading_anomaly'], emitterKind: 'existing_door', emitterRef: 'om_telemetry_reading_ingest door (999751)', tableName: null, sortOrder: 150 },
  { unit: 'om_telemetry', source: 'om_telemetry', events: ['degradation_proposal'], emitterKind: 'existing_door', emitterRef: 'om_telemetry_degradation_sweep door (999751)', tableName: null, sortOrder: 160 },
  { unit: 'om_permits', source: 'om_permits', events: ['obligation_saved', 'obligation_expiry'], emitterKind: 'existing_door', emitterRef: 'om_permits_save + om_permits_expiry_sweep doors (999752/12820)', tableName: null, sortOrder: 170 },
  { unit: 'om_ptw', source: 'om_ptw', events: ['ptw_requested', 'ptw_approved', 'ptw_in_progress', 'ptw_closed', 'ptw_expired'], emitterKind: 'existing_door', emitterRef: 'om_ptw_transition door (999752/12820)', tableName: null, sortOrder: 180 },
  { unit: 'om_windows', source: 'om_windows', events: ['window_saved'], emitterKind: 'existing_door', emitterRef: 'om_windows_save door (999752)', tableName: null, sortOrder: 190 },
  { unit: 'om_connector', source: 'om_connector', events: ['om.noc_event.mapped', 'om.connector.consume_failed'], emitterKind: 'existing_door', emitterRef: 'om connector ingest doors (999760)', tableName: null, sortOrder: 200 },
  { unit: 'om_decommission_refresh', source: 'om_decommission_refresh', events: ['decommission_proposal', 'refresh_proposal'], emitterKind: 'existing_door', emitterRef: 'om_decommission_refresh_propose door (999751)', tableName: null, sortOrder: 210 },
  { unit: 'om_handover', source: 'om_handover', events: ['handover_batch_submitted', 'handover_batch_decided', 'handover_batch_confirmed', 'pac_approved', 'fac_approved', 'hoto_confirmed'], emitterKind: 'existing_door', emitterRef: 'handover batch doors (999721/999722)', tableName: null, sortOrder: 220 },
  { unit: 'om_core', source: 'om_core', events: ['handover_batch_submitted', 'pac_approved', 'fac_approved', 'hoto_confirmed'], emitterKind: 'existing_door', emitterRef: 'om_emit door (999721)', tableName: null, sortOrder: 230 },
];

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
