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
export const RULE_ENGINE_KEYS = ['automation_flows', 'alert_rules', 'derive_rules', 'link_triggers'] as const;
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
  { key: 'automation_flows', label_en: 'Automation flows', label_ar: 'تدفقات الأتمتة', list_sql: 'automation_flows_json()', save_door: 'admin_automation_flow_save', job_code: 'automation_flows', default_priority: 10 },
  { key: 'alert_rules', label_en: 'Alert rules', label_ar: 'قواعد التنبيه', list_sql: 'alert_rules_json()', save_door: 'admin_alert_rule_save', job_code: 'alert_rules', default_priority: 20 },
  { key: 'derive_rules', label_en: 'Derive rules', label_ar: 'قواعد الاشتقاق', list_sql: 'derive_rules_json()', save_door: 'admin_save_derive_rules', job_code: null, default_priority: 30 },
  { key: 'link_triggers', label_en: 'Link triggers', label_ar: 'محفزات الربط', list_sql: 'link_triggers_json()', save_door: 'link_trigger_save', job_code: 'link_triggers', default_priority: 40 },
] as const;

export interface EngineSetting { enabled: boolean; priority: number }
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
    automation_flows: { enabled: true, priority: 10 },
    alert_rules: { enabled: true, priority: 20 },
    derive_rules: { enabled: true, priority: 30 },
    link_triggers: { enabled: true, priority: 40 },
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
      enabled: typeof e.enabled === 'boolean' ? e.enabled : true,
      priority: typeof e.priority === 'number' ? Math.min(999, Math.max(1, Math.trunc(e.priority))) : a.default_priority,
    };
  }
  return {
    enabled: bool('enabled', true), silent_enabled: bool('silent_enabled', true), notify_admins: bool('notify_admins', true),
    heartbeat_stale_minutes: num('heartbeat_stale_minutes', 180, 5, 10080),
    success_stale_hours: num('success_stale_hours', 48, 1, 720),
    connector_stale_hours: num('connector_stale_hours', 48, 1, 720),
    alert_repeat_hours: num('alert_repeat_hours', 24, 1, 720),
    scan_interval_minutes: num('scan_interval_minutes', 15, 1, 1440),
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
