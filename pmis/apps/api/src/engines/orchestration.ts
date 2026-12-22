/**
 * Orchestration registry — the ONE list that gathers every engine.
 *
 * Driving already exists and is NOT duplicated here: automation flows
 * (#3471 `automation_emit_event` + daily pending scan, settings
 * `automation.orchestration` OFF by default, preview/dry-run, fire log,
 * claim-release retry, escalate action), the scheduler gate (main
 * `job_registry` + `jobEnabled`, admin switch with reason/audit, run
 * history in `job_runs`), PMO ticks (#3916 `pmo_ticks`, OFF, journalled)
 * and state/time ticks (#4026). What was missing is the registry OF the
 * engines themselves: which engines exist, their layer (PMIS/PMO/both),
 * triggers, links to other engines, where their complete settings live,
 * which scheduler codes drive them, and their live health. This module
 * is that registry (pure data + pure health derivation); the catalogue
 * door joins it with `job_registry`/`job_runs` at read time. No table,
 * no second store: activation stays in each engine's own admin settings
 * and in `job_registry`; this list only names those doors.
 *
 * Tuple: [key, layer, triggers, links, settings_door, job_codes, carrier]
 * - triggers: how work reaches the engine (event / schedule / request).
 * - links: engines it consumes or feeds (must resolve to registry keys).
 * - settings_door: where a System Admin chooses/activates/adds data —
 *   full settings, no coding; new-risk switches OFF by default there.
 * - job_codes: `job_registry` codes that gate its scheduled passes
 *   (empty = purely event/request driven, nothing to schedule).
 * - carrier: open PR carrying the unified engine, or 'main'.
 */
type EngineLayer = 'pmis' | 'pmo' | 'both';
export interface EngineEntry {
  key: string;
  layer: EngineLayer;
  triggers: string[];
  links: string[];
  settings_door: string;
  job_codes: string[];
  carrier: string;
}

type Row = [string, EngineLayer, string[], string[], string, string[], string];
const ROWS: Row[] = [
  ['settings', 'both', ['request'], ['permissions', 'audit_logs'], 'Settings (registry + scoped values, admin.settings)', [], 'main'],
  ['state_approval', 'both', ['event:state_changed', 'schedule:escalation_tick'], ['time', 'notifications', 'automation', 'locks'], 'Settings > Workflow / Approval levels', ['sla_escalation', 'approval_digest'], 'main'],
  ['time', 'both', ['schedule:daily', 'event:date_reached'], ['state_approval', 'notifications', 'automation'], 'Settings > Schedules (jobs.hours, calendars, SLA rules)', ['daily', 'calendar_year_reset', 'expiry_radar'], 'main'],
  ['notifications', 'both', ['event:notify_emit', 'schedule:policy_tick'], ['settings', 'automation', 'integration'], 'Settings > Alerts > Notifications (type x channel, OFF default)', ['notification_policy', 'daily_digest', 'weekly_digest', 'mail_send', 'web_push'], 'main'],
  ['metrics', 'both', ['schedule:snapshot', 'event:record_changed'], ['registers', 'project_portfolio', 'report_center'], 'PMO settings > Metrics dictionary (tables are the source)', ['dashboard_snapshot'], 'main'],
  ['import', 'both', ['request:upload', 'schedule:resume'], ['registers', 'template_form', 'entity_merge_dedupe', 'data_quality'], 'Settings > Data > Engines + Imports (mapping, preview)', ['import_batch_resume'], 'main'],
  ['export_print', 'both', ['request', 'schedule:export_schedules'], ['report_center', 'template_form'], 'Settings > Data > Engines + Export schedules', ['export_schedules'], 'main'],
  ['template_form', 'both', ['request:generate', 'event:record_created'], ['documents_esign', 'registers'], 'Settings > Data > Engines + Documents > Forms', ['template_change_notice'], 'main'],
  ['search', 'both', ['event:record_changed', 'schedule:index'], ['registers', 'documents_esign', 'labels_i18n'], 'Settings > Data > System values > search_engine', ['document_text_index', 'document_ocr'], 'main'],
  ['scoring_health', 'both', ['schedule:recompute', 'event:record_changed'], ['metrics', 'project_portfolio', 'notifications'], 'Settings > Data > System values > scoring_engine + Health bands', ['daily'], 'main'],
  ['validation_contract', 'both', ['request:save'], ['registers', 'settings'], 'Settings > Data > System values > contract_engine (registry door)', [], 'main'],
  ['labels_i18n', 'both', ['request', 'event:new_key'], ['settings'], 'Settings > Interface + System values > label_engine (require_arabic OFF)', [], 'main'],
  ['attachment', 'both', ['request:upload', 'schedule:rescan'], ['documents_esign', 'retention_archive', 'search'], 'Settings > Data > File limits + System values > attachment_engine (quarantine OFF)', ['malware_rescan', 'storage_purge'], 'main'],
  ['permissions', 'both', ['request'], ['identity_auth', 'audit_logs', 'settings'], 'Settings > Access (matrix, simulate, scope flags)', ['module_no_grants'], 'main'],
  ['audit_logs', 'both', ['event:write', 'schedule:integrity'], ['permissions', 'retention_archive'], 'Settings > Security > View log', ['integrity_chain', 'log_purge', 'security_alerts'], 'main'],
  ['registers', 'both', ['request:save', 'event:record_event'], ['relations_graph', 'validation_contract', 'automation', 'search'], 'Settings > Registers (columns, lists, derive, links)', ['link_triggers'], 'main'],
  ['branding_client_setup', 'both', ['request:install'], ['settings', 'identity_auth', 'import'], 'Settings > Identity (white-label, trial, checklist; admin activates)', [], 'main'],
  ['relations_graph', 'both', ['request:validate', 'event:link_changed'], ['registers', 'project_portfolio'], 'Settings > Register links (editor); catalogue is read-only', ['link_triggers'], 'main'],
  ['locks', 'both', ['request:acquire', 'schedule:expire'], ['state_approval', 'presence_realtime'], 'Settings > Security > Locks', ['daily'], 'main'],
  ['automation', 'both', ['event:engine_event', 'event:pmo_event', 'event:record_event', 'schedule:daily_scan', 'schedule:per_flow'], ['notifications', 'state_approval', 'registers', 'integration', 'project_portfolio'], 'Settings > Alerts > Automations (automation.orchestration master + per-action + event_intake + outbox, ALL OFF; rules OFF; preview + fire log)', ['automation_flows', 'alert_rules'], 'main'],
  ['integration', 'both', ['event:webhook_in', 'schedule:outbound_retry'], ['automation', 'notifications', 'registers'], 'Settings > Integrations (destinations, inbound, OFF default)', ['outbound_send'], 'main'],
  ['report_center', 'both', ['request', 'schedule:report_schedules', 'event:threshold'], ['metrics', 'export_print', 'notifications', 'saved_views'], 'Report Center settings (definitions, schedules, alerts)', ['export_schedules'], 'main'],
  ['connect_messaging', 'both', ['event:message', 'event:presence'], ['notifications', 'presence_realtime', 'identity_auth'], 'Connect settings (DND, presence; notifications stay outside Connect)', [], 'main'],
  ['comments', 'both', ['event:comment'], ['notifications', 'registers', 'documents_esign'], 'Settings > Alerts > Threads (OFF default)', [], 'main'],
  ['data_quality', 'both', ['schedule:scan', 'event:record_changed'], ['registers', 'automation', 'notifications'], 'Settings > Data > Quality (checks; remediation via automation flows)', ['daily'], 'main'],
  ['allocation_capacity', 'pmo', ['schedule:pmo_ticks', 'event:demand_accepted'], ['project_portfolio', 'finance_evm', 'automation'], 'PMO settings > Allocation', ['pmo_ticks'], 'main'],
  ['finance_evm', 'pmo', ['schedule:pmo_ticks', 'event:record_changed'], ['project_portfolio', 'metrics', 'report_center'], 'PMO settings > Finance (multi-currency, overrun tick OFF)', ['pmo_ticks'], 'main'],
  ['project_portfolio', 'both', ['event:gate_decided', 'event:demand_accepted', 'schedule:pmo_ticks'], ['state_approval', 'metrics', 'automation', 'relations_graph', 'finance_evm'], 'PMO settings (type, gates, path; ticks OFF default)', ['pmo_ticks', 'daily_plan'], 'main'],
  ['widget_kpi', 'both', ['request', 'schedule:snapshot'], ['metrics', 'saved_views'], 'Settings > Custom widgets (OFF default; reads metrics dictionary)', ['dashboard_snapshot'], '#1942'],
  ['identity_auth', 'both', ['request:sign_in', 'schedule:expiry'], ['permissions', 'audit_logs', 'notifications'], 'Settings > Security (SSO/SCIM, MFA, passkeys, invitations)', ['historical_waiver_expire'], '#3906'],
  ['numbering', 'both', ['event:record_created'], ['registers', 'documents_esign'], 'Settings > Documents > Numbering (format, scope, reset)', [], '#1934'],
  ['retention_archive', 'both', ['schedule:purge'], ['attachment', 'audit_logs', 'documents_esign'], 'Settings > Security > Retention + Recycle bin (keep by default)', ['storage_purge', 'log_purge'], 'main'],
  ['backup_dr', 'both', ['schedule:backup_check'], ['settings', 'retention_archive'], 'Settings > Backup (schedule, verify, retention)', ['backup_check'], '#3898'],
  ['offline_sync', 'both', ['event:reconnect', 'request:sync'], ['registers', 'connect_messaging', 'entity_merge_dedupe'], 'Field mode / mobile settings (queue kinds, conflict rule)', [], 'main'],
  ['presence_realtime', 'both', ['event:heartbeat'], ['connect_messaging', 'locks'], 'Presence opt-in setting (visibility OFF default)', [], 'main'],
  ['saved_views', 'both', ['request', 'schedule:subscription'], ['registers', 'report_center', 'notifications', 'automation'], 'Views (filter, grouping, share, subscription)', ['daily_digest'], '#3713'],
  ['entity_merge_dedupe', 'both', ['request:merge', 'schedule:scan'], ['registers', 'import', 'audit_logs'], 'Duplicate rows / merge door (relink + audit; auto-merge is a decision, not built)', ['contractor_alerts'], '#4016'],
  ['documents_esign', 'both', ['request:send_envelope', 'event:slot_filled'], ['attachment', 'template_form', 'notifications', 'integration'], 'Documents settings (slots; e-sign OFF default)', ['document_ocr'], 'main'],
  ['ai_ask', 'both', ['request:ask', 'schedule:ai_retention'], ['settings', 'search', 'audit_logs', 'notifications'], 'Settings > AI (providers, features, Ask gates, governance; OFF default)', ['ai_retention', 'ai_ask_memory'], '#4059'],
  ['excel_file_protection', 'both', ['request:upload', 'request:download'], ['attachment', 'template_form', 'validation_contract'], 'Settings > Data > File limits + Excel template identity (internal engine only)', [], 'main'],
  ['trust_signing', 'both', ['request:sign', 'event:envelope_signed'], ['documents_esign', 'identity_auth', 'audit_logs', 'integration'], 'Settings > Trust (signing keys, HSM/KMS, vendor keys; OFF default)', [], '#4051'],
  ['steering_committee', 'pmo', ['request:meeting', 'event:decision', 'schedule:pmo_ticks'], ['project_portfolio', 'state_approval', 'connect_messaging', 'report_center'], 'PMO settings > Steering committee (levels, meetings, minutes; highest approval authority)', ['pmo_ticks'], '#4050'],
  ['app_marketplace', 'both', ['request:install', 'event:release'], ['settings', 'permissions', 'audit_logs'], 'Settings > App Marketplace (system packages only, admin activates)', [], 'main'],
  ['gis_maps', 'both', ['request:map', 'event:site_changed'], ['registers', 'project_portfolio', 'search'], 'Settings > GIS (layers, map provider option; OFF default)', [], 'main'],
  ['positions_permissions', 'both', ['request:assign', 'event:role_changed'], ['permissions', 'identity_auth', 'audit_logs'], 'Settings > Access > Positions (responsibilities per role, one-click grant)', ['module_no_grants'], '#3926'],
  ['design_carbon', 'both', ['request:render'], ['labels_i18n', 'settings'], 'Settings > Interface (Carbon design profile, density, theme)', [], 'main'],
  ['plc_lifecycle', 'pmo', ['event:gate_decided', 'schedule:pmo_ticks'], ['project_portfolio', 'state_approval', 'metrics', 'report_center'], 'PMO settings > Project life cycle (phases, gates, acceptance; ticks OFF default)', ['pmo_ticks'], 'main'],
];

/** Frozen engine count (architecture review P4): a new engine replaces/merges, never silently grows the list. */
export const EXPECTED_ENGINE_COUNT = 47;

export const ENGINE_REGISTRY: EngineEntry[] = ROWS.map(
  ([key, layer, triggers, links, settings_door, job_codes, carrier]) =>
    ({ key, layer, triggers, links, settings_door, job_codes, carrier }),
);

/** Registry integrity: unique keys, every link resolves, every engine names triggers + a settings door. */
export function registryErrors(entries: EngineEntry[] = ENGINE_REGISTRY): string[] {
  const errs: string[] = [];
  if (entries.length !== EXPECTED_ENGINE_COUNT) errs.push(`engine_count:${entries.length}!=${EXPECTED_ENGINE_COUNT}`);
  const keys = new Set<string>();
  for (const e of entries) {
    if (keys.has(e.key)) errs.push(`duplicate_key:${e.key}`);
    keys.add(e.key);
    if (!e.triggers.length) errs.push(`no_triggers:${e.key}`);
    if (e.settings_door.trim().length < 20) errs.push(`no_settings_door:${e.key}`);
    if (!/^(main|#\d+(\/#\d+)*)$/.test(e.carrier.trim())) errs.push(`stale_carrier:${e.key}:${e.carrier}`);
    if (new Set(e.links).size !== e.links.length) errs.push(`duplicate_link:${e.key}`);
    if (new Set(e.job_codes).size !== e.job_codes.length) errs.push(`duplicate_job_code:${e.key}`);
  }
  for (const e of entries) for (const l of e.links) if (!keys.has(l)) errs.push(`unresolved_link:${e.key}->${l}`);
  return errs;
}

export interface JobState { code: string; is_active: boolean; cadence: string; last_run_at: string | null; last_error: boolean }

/**
 * Live health of one engine from the scheduler registry it already uses.
 * 'event_driven' = no scheduled pass to gate; 'not_registered' = its job
 * code is not in job_registry yet (carrier not merged); 'off' = admin
 * switched every pass off; 'partial' = some passes off; 'error' = the
 * latest run of an active pass failed; 'ok' otherwise.
 */
export function engineHealth(entry: EngineEntry, jobs: Map<string, JobState>): string {
  if (!entry.job_codes.length) return 'event_driven';
  const present = entry.job_codes.map((c) => jobs.get(c)).filter((j): j is JobState => !!j);
  if (!present.length) return 'not_registered';
  const active = present.filter((j) => j.is_active);
  if (!active.length) return 'off';
  if (active.some((j) => j.last_error)) return 'error';
  if (active.length < entry.job_codes.length) return 'partial';
  return 'ok';
}

/** The orchestration section of the catalogue: registry + live scheduler state + driving doors. */
export function orchestrationView(
  jobs: JobState[],
  extra: { automation_settings: unknown; automation_flows_present: boolean; pmo_ticks_present: boolean; job_runs_available?: boolean },
): Record<string, unknown> {
  const byCode = new Map(jobs.map((j) => [j.code, j]));
  const engines = ENGINE_REGISTRY.map((e) => ({
    ...e,
    health: engineHealth(e, byCode),
    jobs: e.job_codes.map((c) => byCode.get(c) ?? { code: c, is_active: false, cadence: null, last_run_at: null, last_error: false, registered: false }),
  }));
  const count = (h: string) => engines.filter((e) => e.health === h).length;
  return {
    registry: 'engines/orchestration.ts',
    engine_count: engines.length,
    layers: {
      pmis: engines.filter((e) => e.layer === 'pmis').length,
      pmo: engines.filter((e) => e.layer === 'pmo').length,
      both: engines.filter((e) => e.layer === 'both').length,
    },
    health_counts: { ok: count('ok'), off: count('off'), partial: count('partial'), error: count('error'), event_driven: count('event_driven'), not_registered: count('not_registered') },
    registry_errors: registryErrors(),
    driving: {
      event_intake: 'automation_emit_event(source, event, subject, dedupe) — #3471, OFF until automation.orchestration event_intake is on',
      outbox: 'automation_event_outbox (#3471, P4): transactional enqueue in the emitter transaction, canonical layer-free occurrence dedupe, drain with admin max-attempts/retry/batch, dead-letter kept; OFF until the outbox switch is on',
      flows: 'Settings > Alerts > Automations (#3471): rules OFF, preview/dry-run, fire log, claim-release retry, escalate action',
      scheduler: 'job_registry + jobEnabled (main): admin switch per loop with reason/audit; run history in job_runs (Logs > Job runs)',
      pmo_ticks: 'pmo_ticks (#3916): six ticks OFF, journalled in pmo_tick_runs, loop gated by job_registry code pmo_ticks',
      state_time_ticks: '#4026 state/approval + time/scheduler/calendar/locks',
      activation: 'System Admin only, in each engine settings door above and job_registry; nothing here activates anything',
    },
    automation_settings: extra.automation_settings,
    automation_flows_present: extra.automation_flows_present,
    pmo_ticks_present: extra.pmo_ticks_present,
    job_runs_available: extra.job_runs_available ?? true,
    engines,
  };
}
