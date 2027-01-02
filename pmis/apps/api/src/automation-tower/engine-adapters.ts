/**
 * Adapters over the four rule engines that already exist (99962): this module
 * is not a rule engine and evaluates nothing. The four engines keep their own
 * storage, save doors and evaluation:
 *   automation_flows (4297, admin_automation_flow_save / automation_flows_json)
 *   alert_rules      (0342, admin_alert_rule_save / alert_rules_json)
 *   derive_rules     (0363, admin_save_derive_rules / derive_rules_json)
 *   link_triggers    (0629, link_trigger_save / link_triggers_json)
 * This module is the compatibility layer: it names the four engines once,
 * normalises a rule row of any of them into one shape, and applies the unified
 * settings (automation.control_tower: per-engine enabled + priority) without
 * changing any engine's own behaviour. Existing doors are untouched; the
 * Control Tower and the silent-failure monitor read through here. Decision
 * 520 single-owner: extend the one Event -> Condition -> Action engine for
 * new rule behaviour, never add another engine beside these adapters.
 */
/** Canonical engine order (one priority everywhere): link proposals first, then derived values, then automation actions, then alert notifications. Mirrors AUTOMATION_ENGINE_PRIORITY in jobs/event-coverage-registry; settings may reprioritise or disable per engine. */
export const RULE_ENGINE_KEYS = ['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules'] as const;
export type RuleEngineKey = (typeof RULE_ENGINE_KEYS)[number];

export interface RuleEngineAdapter {
  key: RuleEngineKey;
  label_en: string;
  label_ar: string;
  /** The existing read door (unchanged) that lists this engine's rules. */
  list_sql: string;
  /** The existing save door (unchanged); the tower never writes rules itself. */
  save_door: string;
  /** The job_runs / job_registry code of its scheduled pass, when it has one. */
  job_code: string | null;
  default_priority: number;
}

export const RULE_ENGINE_ADAPTERS: readonly RuleEngineAdapter[] = [
  { key: 'automation_flows', label_en: 'Automation flows', label_ar: 'تدفقات الأتمتة', list_sql: 'automation_flows_json()', save_door: 'admin_automation_flow_save', job_code: 'automation_flows', default_priority: 30 },
  { key: 'alert_rules', label_en: 'Alert rules', label_ar: 'قواعد التنبيه', list_sql: 'alert_rules_json()', save_door: 'admin_alert_rule_save', job_code: 'alert_rules', default_priority: 40 },
  { key: 'derive_rules', label_en: 'Derive rules', label_ar: 'قواعد الاشتقاق', list_sql: 'derive_rules_json()', save_door: 'admin_save_derive_rules', job_code: null, default_priority: 20 },
  { key: 'link_triggers', label_en: 'Link triggers', label_ar: 'محفزات الربط', list_sql: 'link_triggers_json()', save_door: 'link_trigger_save', job_code: 'link_triggers', default_priority: 10 },
] as const;

interface EngineSetting { enabled: boolean; priority: number }
export interface TowerSettings {
  enabled: boolean;
  silent_enabled: boolean;
  notify_admins: boolean;
  heartbeat_stale_minutes: number;
  success_stale_hours: number;
  connector_stale_hours: number;
  alert_repeat_hours: number;
  scan_interval_minutes: number;
  engines: Record<RuleEngineKey, EngineSetting>;
}

export const TOWER_DEFAULTS: TowerSettings = {
  enabled: true, silent_enabled: true, notify_admins: true,
  heartbeat_stale_minutes: 180, success_stale_hours: 48, connector_stale_hours: 48,
  alert_repeat_hours: 24, scan_interval_minutes: 15,
  engines: {
    link_triggers: { enabled: true, priority: 10 },
    derive_rules: { enabled: true, priority: 20 },
    automation_flows: { enabled: true, priority: 30 },
    alert_rules: { enabled: true, priority: 40 },
  },
};

/** Merge a stored/partial settings object over the defaults; unknown keys are dropped. */
export function normalizeTowerSettings(raw: unknown): TowerSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (k: string, d: number, lo: number, hi: number) => {
    const n = typeof v[k] === 'number' ? Math.trunc(v[k] as number) : d;
    return Math.min(hi, Math.max(lo, n));
  };
  const bool = (k: string, d: boolean) => (typeof v[k] === 'boolean' ? (v[k] as boolean) : d);
  const engines = {} as Record<RuleEngineKey, EngineSetting>;
  const rawEngines = (v.engines && typeof v.engines === 'object' ? v.engines : {}) as Record<string, unknown>;
  for (const a of RULE_ENGINE_ADAPTERS) {
    const e = (rawEngines[a.key] && typeof rawEngines[a.key] === 'object' ? rawEngines[a.key] : {}) as Record<string, unknown>;
    engines[a.key] = {
      enabled: typeof e.enabled === 'boolean' ? e.enabled : TOWER_DEFAULTS.engines[a.key].enabled,
      priority: typeof e.priority === 'number' ? Math.min(999, Math.max(1, Math.trunc(e.priority))) : TOWER_DEFAULTS.engines[a.key].priority,
    };
  }
  return {
    enabled: bool('enabled', TOWER_DEFAULTS.enabled), silent_enabled: bool('silent_enabled', TOWER_DEFAULTS.silent_enabled), notify_admins: bool('notify_admins', TOWER_DEFAULTS.notify_admins),
    heartbeat_stale_minutes: num('heartbeat_stale_minutes', TOWER_DEFAULTS.heartbeat_stale_minutes, 5, 10080),
    success_stale_hours: num('success_stale_hours', TOWER_DEFAULTS.success_stale_hours, 1, 720),
    connector_stale_hours: num('connector_stale_hours', TOWER_DEFAULTS.connector_stale_hours, 1, 720),
    alert_repeat_hours: num('alert_repeat_hours', TOWER_DEFAULTS.alert_repeat_hours, 1, 720),
    scan_interval_minutes: num('scan_interval_minutes', TOWER_DEFAULTS.scan_interval_minutes, 1, 1440),
    engines,
  };
}

export interface UnifiedRule {
  engine: RuleEngineKey;
  id: string;
  code: string;
  enabled: boolean;
  /** Effective: the rule's own switch AND the unified engine switch AND the tower switch. */
  effective_enabled: boolean;
  priority: number;
}

/** Normalise one rule row of any engine into the unified shape (compat adapter). */
export function normalizeRule(engine: RuleEngineKey, row: Record<string, unknown>, settings: TowerSettings): UnifiedRule {
  const own = row.enabled !== false && row.is_active !== false;
  const eng = settings.engines[engine];
  return {
    engine,
    id: String(row.id ?? row.key ?? row.code ?? ''),
    code: String(row.code ?? row.key ?? row.id ?? ''),
    enabled: own,
    effective_enabled: own && eng.enabled && settings.enabled,
    priority: eng.priority,
  };
}

/** Engines in unified evaluation order: priority, then the canonical order. */
export function orderedEngines(settings: TowerSettings): RuleEngineAdapter[] {
  return [...RULE_ENGINE_ADAPTERS].sort((a, b) =>
    settings.engines[a.key].priority - settings.engines[b.key].priority
    || RULE_ENGINE_KEYS.indexOf(a.key) - RULE_ENGINE_KEYS.indexOf(b.key));
}

/** Codes with a real re-runner in the tower (each records a job_runs heartbeat). */
export const RETRY_RUNNER_CODES = [
  'daily', 'automation_flows', 'security_alerts', 'backup_check', 'log_purge',
  'daily_plan', 'historical_waiver_expire', 'silent_failure_monitor',
] as const;

/** Every other registry code, with the reason it has no tower retry path yet.
 * A new registry code must land in exactly one of the two lists (test-enforced),
 * so no job is added without a retry decision. */
export const NON_RETRYABLE_REASONS: Record<string, string> = {
  notification_policy: 'runs inside the daily pass', notifications_retention: 'retention purge, scheduler-owned', daily_digest: 'digest send is not idempotent from the tower',
  weekly_digest: 'digest send is not idempotent from the tower', approval_digest: 'digest send is not idempotent from the tower',
  sla_escalation: 'runs inside the daily pass', contractor_alerts: 'runs inside the daily pass',
  dashboard_snapshot: 'weekly snapshot rebuild is owned by its scheduler', calendar_year_reset: 'year-boundary only',
  alert_rules: 'evaluated by its own scheduler pass', link_triggers: 'evaluated by its own scheduler pass',
  module_no_grants: 'runs inside the daily pass', expiry_radar: 'runs inside the daily pass',
  template_change_notice: 'runs inside the daily pass', sales_readiness: 'fail-closed loop, activation screen owns it',
  client_setup_overdue: 'runs inside the daily pass', integrity_chain: 'security loop, scheduler-owned',
  storage_purge: 'destructive purge, scheduler-owned', malware_rescan: 'security loop, scheduler-owned',
  mail_send: 'queue drain is continuous', web_push: 'queue drain is continuous',
  outbound_send: 'queue drain is continuous', inbound_retry: 'inbound retry queue drain is continuous, retry policy owns its backoff',
  document_text_index: 'queue drain is continuous',
  document_ocr: 'queue drain is continuous', import_batch_resume: 'resumes on its own tick',
  export_schedules: 'scheduled exports own their runs', weather_refresh: 'external refresh tick',
  data_reset_cooloff: 'cool-off notice tick', ai_retention: 'runs inside the daily pass',
  pmo_ticks: 'runs inside the daily pass', ai_ask_memory: 'runs inside the daily pass',
  pmo_report_schedules: 'scheduled reports own their runs', task_due: 'runs inside the daily pass',
  ext_sync: 'fail-closed loop, activation screen owns it', jira_sync: 'fail-closed loop, activation screen owns it',
  erp_sync: 'ERP item-mirror sync tick, activation screen owns it',
  approval_escalation: 'fail-closed loop, activation screen owns it', zoom_sync: 'queue drain is continuous',
  m365_files: 'SharePoint/OneDrive connector sync tick, queue drain is continuous, activation screen owns it',
  ai_semantic_ingest_documents: 'ingest queue drain', ai_semantic_ingest_messages: 'ingest queue drain',
  ai_semantic_ingest_mail: 'ingest queue drain', ai_semantic_ingest_calendar: 'ingest queue drain',
  ai_semantic_ingest_dashboards: 'ingest queue drain', ai_semantic_tombstones: 'ingest queue drain',
  ai_visual_retention: 'runs inside the daily pass', ai48_triggers: 'runs inside the daily pass',
  steering_committee: 'runs inside the daily pass', automation_event_bus: 'event bus drain is continuous',
  automation_reliability: 'hourly reliability tick owns its saga retries and conflict reviews, seeded OFF',
  durable_jobs: 'durable queue drain is continuous', absence_delegation: 'runs inside the daily pass',
  connector_maintenance: 'hourly connector maintenance tick owns its renewals',
  connector_self_healing: 'self-healing tick owns its probes',
  field_assignment_lifecycle: 'runs inside the daily pass',
  teams_dispatch: 'connector dispatch queue drain is continuous, activation screen owns it',
  slack_dispatch: 'connector dispatch queue drain is continuous, activation screen owns it',
  mobile_push: 'push queue drain is continuous',
  inbound_pull: 'inbound pull tick, seeded OFF, activation screen owns it',
  om_connector: 'O&M connector ingest tick, seeded OFF, activation screen owns it',
  connector_retry: 'connector retry queue drain is continuous, retry policy owns its backoff, seeded OFF',
  itsm_sync: 'ServiceNow/Zendesk sync tick, seeded OFF, activation screen owns it',
  mailbox_sync: 'mailbox sync tick, seeded OFF, activation screen owns it',
  ai_eval_scheduled: 'weekly AI evaluation schedule, seeded OFF, activation screen owns it',
  plc_governance: 'hourly PLC governance tick owns its escalations',
  pmo_control_tower: 'hourly PMO control tower scan tick owns its runs',
  asset_decommission: 'runs inside the daily pass, seeded OFF until assets.decommission is enabled',
  material_replenishment: 'daily shortage-to-PR tick owns its drafts, setting-gated',
};

/** Retryable = registered in job_registry AND backed by a real runner. */
export function retryableCodes(registryCodes: readonly string[]): string[] {
  const runners = new Set<string>(RETRY_RUNNER_CODES);
  return registryCodes.filter((c) => runners.has(c));
}

/** Map a connector kind/key to its pmo_connectors catalogue key, or null. */
export function pmoConnectorSeenKey(kind: string): string | null {
  const k = kind.toLowerCase();
  if (['teams', 'slack', 'zoom', 'google_meet', 'connect', 'scim', 'esign'].includes(k)) return 'connect';
  if (['erp', 'sap', 'oracle', 'jira'].includes(k)) return 'erp';
  if (['mobile', 'push', 'fcm', 'apns'].includes(k)) return 'mobile';
  if (['odata', 'odata_bi', 'bi'].includes(k)) return 'odata_bi';
  if (k === 'dashboard') return 'dashboard';
  return null;
}
