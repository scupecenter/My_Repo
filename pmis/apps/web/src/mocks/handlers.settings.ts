import type { FlowSettings } from '@/api/dashboardFlow';
import { threadCfg } from './commentThreads';
// MSW handlers for phase 3b: work calendar, rules, freeze, DLP, idle days, notification policy, log retention,
// staff visibility, security log, integrity, online now. Synthetic data; validation mirrors the contract.
import { isSafeTileTemplate } from '@/lib/tileMap';
import { isFooterContactEmail } from '@/lib/systemFooter';
import { DEFAULT_DISPLAY_NAME, SYSTEM_IDENTIFIER } from '@/lib/engines';
import { sblock } from './signinBlock';
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { ContractorRulesInput, Holiday, NotificationPolicyInput, SecurityLogEntry, SlaPublishPreview, SlaRuleSet, SlaTaskRule, TeamScopeMatch, TeamScopeMatchInput, TeamSpecialization, WeightSet } from '@/api/types';
import { tripoliToday } from '@/lib/today';
import { weightIssues } from '@/lib/weights';
import { NAV_SIDE } from '@/lib/navLayout';
import { accountKeyOf, capacityPlan, fieldFormRows, fieldForms, CARD_KEYS, cred, db, identity, loginBgSlots, loginPage, loginPagePublic, putUiAssetBytes, save, stepUpValid, uiAssetBytesOf, viewer, aiConfig, aiCalls, aiAskSessions, aiSemantic, aiSemanticState, aiVisual, aiVisualRows, type AiAskSessionRec, type FieldFormQcPointRec, type FieldFormRow } from './db';
import { BRANDS, isBrand } from '@/lib/brands';
import { APPEARANCE_OPTIONS } from '../lib/appearance';
import { guard, page, problem, stepUp } from './handlers';
import { byId, staffRef, uid } from './ids';
import { STAFF } from './staff';
import { SITE_COUNT, mapItem, siteIdOf, siteIndex, siteMeta } from './sites';
import type { TableDisplaySetting } from '@/api/display';
import { UI_FEATURES_SEED, type UiFeaturesSetting } from '@/api/uiFeatures';
import { CONNECT_MOBILE_SEED, connectMobileValue, resolveConnectMobileSettings } from '@/api/connectMobile';
import { CALENDAR_CODES, CATALOGUE, COMPLETENESS, MAIL_KIND_CATALOGUE, MISMATCH, initCfg, GATES, MILESTONES, OPEN_TASKS, SCENARIOS, START_EVENT_CODES, TASK_DEFS, type SlaSetRec, type WeightRec } from './settingsData';
import { newDeviceState } from './newDevice';
import { passkeyDto, passkeyState, type MockPasskey } from './passkeys';

const B = API_BASE;
// 9886: the due-date overdue escalation policy (off by default; email/push stay off)
interface DdeState { enabled: boolean; overdue_days: number[]; escalate_after_days: number; quiet_start: number; quiet_end: number; channels: { in_app: boolean; email: boolean; push: boolean }; version: number }
const DDE = (): DdeState => { const c = C() as ReturnType<typeof C> & { dueDateEscalation?: DdeState }; return (c.dueDateEscalation ??= { enabled: false, overdue_days: [1, 3, 7], escalate_after_days: 3, quiet_start: 22, quiet_end: 7, channels: { in_app: true, email: false, push: false }, version: 0 }); };
const TODAY = '2026-10-25';
const C = () => db().cfg;
export const flowConfig = (): FlowSettings => { const c = C() as ReturnType<typeof C> & { flow?: FlowSettings }; return c.flow ??= { enabled: true, weeks: 12, task_series: true, version: 0 }; };

/** W8 (0.15.64): the defaults of the Display menu, the seed look until an admin saves them. */
const TD = () => (C().tableDisplay ??= { defaults: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true, select_all_max: 2000, rangeedit: true }, version: 0 } as TableDisplaySetting);
/** 0.15.102: the interface features, the seed until an admin saves them. */
/** One saved ui.features section (for the handlers of other screens that read a setting). */
export const getUiFeaturesSection = (name: string): unknown => (UF().sections as unknown as Record<string, unknown>)[name];
const UF = () => (C().uiFeatures ??= { sections: structuredClone(UI_FEATURES_SEED), version: 0 } as UiFeaturesSetting);
/** 0.15.9669 (migration 9669): the PMO allocation settings (the PMO type is a setting; it gates no feature). */
const pmoAllocSettings = { pmo_type: null as string | null, default_mode: 'hours', default_weekly_hours: 40, over_allocation_pct: 100, request_ttl_days: 7, simulation_weeks: 8, notify_decisions: false, reallocation_enabled: false, reallocation_go_live_weight: 60, reallocation_capacity_weight: 40, reallocation_min_score: 50, reallocation_horizon_weeks: 8, qualification_guard_enabled: false, qualification_warn_only: false, qualification_mode: 'off', qualification_min_levels: {} as Record<string, string>, qualification_proof_required_skills: [] as string[], qualification_certificate_codes: {} as Record<string, string>, critical_skill_codes: [] as string[], critical_skill_requirements: [] as { skill_code: string; min_level?: string | null; mandatory_certificate?: boolean; certificate_code?: string | null; require_evidence?: boolean; require_expiry?: boolean }[], qualification_warn_days: 30, qualification_waiver_enabled: true, qualification_waiver_max_days: 366, qualification_notify_enabled: false, initiation_ai_draft_enabled: false, version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
/** A mock store saved before 0.9.1 has no match table, one saved before 0.12.9 no catalogue: start it from the seed. */
const SM = () => (C().scopeMatch?.catalogue ? C().scopeMatch : (C().scopeMatch = initCfg().scopeMatch));
interface PtmState { map: { source: string; party_type: string }[]; party_types: string[]; company_types: string[]; version: number; can_edit: boolean }
const PTM = (): PtmState => { const c = C() as ReturnType<typeof C> & { partyTypeMap?: PtmState }; return (c.partyTypeMap ??= { map: [{ source: 'cwcontractor', party_type: 'cw_contractor' }, { source: 'tevendor', party_type: 'te_vendor' }, { source: 'gecol', party_type: 'gecol' }, { source: 'gecolcontractor', party_type: 'gecol' }, { source: 'hlc', party_type: 'hlc' }, { source: 'supplier', party_type: 'supplier' }, { source: 'landlord', party_type: 'landlord' }, { source: 'other', party_type: 'other' }], party_types: ['cw_contractor', 'te_vendor', 'gecol', 'hlc', 'supplier', 'landlord', 'other'], company_types: ['CW Contractor', 'TE Vendor', 'GECOL Contractor', 'Dismantle Contractor', 'In-House', 'Other'], version: 8, can_edit: isAdmin() }); };
const CR = () => (C().contractorRules ??= initCfg().contractorRules);
/** Contractor performance (contract 0.15.89): demo thresholds, kept in memory; the report is computed from them in the mock like the API does. */
const PERF_DEFAULT = { min_sample: 3, snag_overdue_pct: { amber: 10, red: 25 }, snag_return_pct: { amber: 20, red: 40 }, quality_fail_pct: { amber: 10, red: 20 }, contract_expiry_days: { amber: 60, red: 15 } };
interface AlertRuleRow {
  id: string; code: string; kind: 'weekly_status_missing' | 'record_idle' | 'task_overdue' | 'kpi_threshold' | 'advance_unsettled' | 'invoice_due_soon' | 'link_orphans' | 'sla_breach' | 'link_empty' | 'dlp_ending' | 'result_failed' | 'date_approaching' | 'stock_below_reorder' | 'region_progress_drop' | 'stuck_site' | 'contractor_rejection_spike' | 'link_conflict' | 'company_doc_expiry'; params: Record<string, unknown>; audience: Record<string, unknown>;
  title_en: string; title_ar: string; body_en: string; body_ar: string; link: string | null; enabled: boolean; locked: boolean; version: number;
  created_at: string; updated_at: string;
}
const ALERT_RULES: AlertRuleRow[] = [
  {
    id: '00000000-0000-4000-8000-000000000001', code: 'weekly-status-missing', kind: 'weekly_status_missing', params: {}, audience: { type: 'system_admin' },
    title_en: 'Weekly status missing: {{region}}', title_ar: 'تحديث أسبوعي مفقود: {{region}}',
    body_en: 'No Weekly status update was filed for {{region}} this working week.', body_ar: 'لم يُقدَّم تحديث الحالة الأسبوعي لمنطقة {{region}} هذا الأسبوع.',
    link: '/project-status', enabled: true, locked: false, version: 1, created_at: '2026-11-27T00:00:00.000Z', updated_at: '2026-11-27T00:00:00.000Z',
  },
];

/** Automation rules (I-1 stage 1, contract 0.15.4297, migration 4297): trigger + conditions + actions, kept in memory like ALERT_RULES. */
interface AutomationFlowRow {
  id: string; code: string; name_en: string; name_ar: string; trigger: Record<string, unknown>; conditions: Record<string, unknown> | null;
  actions: Record<string, unknown>[]; enabled: boolean; version: number; created_at: string; updated_at: string;
}
const AUTOMATION_FLOWS: AutomationFlowRow[] = [
  {
    id: '00000000-0000-4000-8000-000000000002', code: 'issue-approved-notify', name_en: 'Issue approved', name_ar: 'اعتماد مشكلة',
    trigger: { kind: 'state_changed', register_key: 'issues', to: ['approved'] }, conditions: null,
    actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'Issue approved: {{record}}', title_ar: 'تم اعتماد مشكلة: {{record}}', body_en: '{{record}} was approved.', body_ar: 'تم اعتماد {{record}}.' }],
    enabled: false, version: 1, created_at: '2026-12-07T00:00:00.000Z', updated_at: '2026-12-07T00:00:00.000Z',
  },
];
let ORCHESTRATION = { enabled: false, assign: false, transition: false, create: false, fill: false, comment: false, escalate: false, email: false, webhook: false, event_intake: false, outbox: false, outbox_max_attempts: 5, outbox_retry_minutes: 15, outbox_batch: 100, version: 0 };
let GOVERNANCE = {
  enabled: false, notify_admins: true, max_actions_per_run: 100, version: 0,
  approval: { enabled: false, escalate_after_days: 3, auto_approve_after_days: 0, allow_final: false, registers: [] as string[], max_level: 9, exclude_returned: true, notify_ball_holder: true, max_per_run: 50 },
  duplicate: { enabled: false, min_confidence: 100, party_types: [] as string[], max_per_run: 20 },
  data_quality: { enabled: false, registers: [] as string[], states: ['entry', 'in_review'] as string[], trim: true, collapse_spaces: true, empty_to_null: true, lower_email: true, max_per_run: 100 },
  quarantine: { enabled: false, min_age_hours: 24, profiles: [] as string[], allow_skipped: false, max_per_run: 100 },
  permission: { enabled: false, renew_within_days: 7, extend_days: 30, max_renewals: 3, include_assignments: true, include_delegations: true, exclude_system_admins: true, max_per_run: 100 },
  recent_runs: [] as unknown[], doors: { contractor_merge: false, attachment_status: false, attachments_table: false },
};
const AUTOMATION_CATALOGUE = {
  triggers: [{ kind: 'state_changed', params: ['register_key', 'to'] }, { kind: 'date_reached', params: ['register_key', 'date_field', 'days_before', 'days_after'] }, { kind: 'record_idle', params: ['register_key', 'state', 'days'] }, { kind: 'weekly_status_missing', params: [] }, { kind: 'pmo_event', params: ['event'] }, { kind: 'engine_event', params: ['source', 'event'] }, { kind: 'record_event', params: ['register_key', 'event', 'field'] }, { kind: 'scheduled', params: ['every_hours'] }],
  pmo_events: ['gate_decided', 'demand_accepted'],
  record_events: ['created', 'updated', 'field_changed'],
  engine_sources: ['pmo', 'approval', 'task', 'register', 'finance', 'integration', 'notification', 'report', 'document', 'calendar'],
  states: ['submitted', 'in_review', 'approved', 'returned'],
  record_states: ['entry', 'in_review', 'in_approval', 'approved'],
  audiences: ['system_admin', 'module', 'group', 'role', 'ball_holder', 'explicit'],
  action_types: ['notify', 'escalate', 'email', 'webhook', 'assign', 'transition', 'create', 'fill', 'comment', 'link_proposal', 'pm_draft'],
  registers: [{ register_key: 'issues', name_en: 'Issue Log', name_ar: 'سجل البلاغات', module_key: 'sites' }],
  date_fields: [{ register_key: 'issues', code: 'target_date', label_en: 'Target Date', label_ar: 'التاريخ المستهدف' }],
  groups: [{ id: '00000000-0000-4000-8000-000000000003', name: 'Site managers' }],
  roles: [{ code: 'site_manager', name_en: 'Site Manager' }],
  schedules: [{ id: '00000000-0000-4000-8000-000000000004', name_en: 'Weekly site check', name_ar: 'الفحص الأسبوعي للموقع', register_key: 'issues', active: true }],
  fields: [{ register_key: 'issues', code: 'priority', label_en: 'Priority', label_ar: 'الأولوية' }],
  users: [{ id: '00000000-0000-4000-8000-000000000007', name: 'Site Manager' }],
  modules: [{ key: 'sites', name_en: 'Sites' }],
};
/** PMO-07 (0.15.9613, migration 9613): PMO finance — funding, FX rates, cost classes, ledger (in-memory; disbursement sums are same-currency only; the mock entry status ignores the tolerance). */
let pmfSettings: { base_currency: string; match_tolerance_pct: number; require_invoice_match: boolean; version: number } = { base_currency: 'LYD', match_tolerance_pct: 5, require_invoice_match: true, version: 1 };
const pmfSettingsView = () => ({ base_currency: pmfSettings.base_currency, match_tolerance_pct: pmfSettings.match_tolerance_pct, require_invoice_match: pmfSettings.require_invoice_match, pmo_type: 'controlling', updated_at: null, updated_by: null, version: pmfSettings.version, can_edit: isAdmin() });
type PmfSource = { id: string; name: string; funder_party_id: string | null; funder_name: string | null; site_id: string | null; site_code: string | null; site_name: string | null; contract_ref: string | null; currency: string; committed_amount: number; committed_base: number | null; disbursed: number | null; disbursed_base: number | null; remaining: number | null; remaining_base: number | null; rates_missing: boolean; disbursements: number; status: 'active' | 'closed'; notes: string | null; created_at: string; updated_at: string };
let pmfSources: PmfSource[] = [];
let pmfRates: { id: string; from_currency: string; to_currency: string; rate: number; effective_date: string; source: string | null; created_at: string }[] = [];
let pmfClasses: { scope: 'site' | 'party'; ref: string; cost_class: 'capex' | 'opex'; updated_at: string; updated_by: null }[] = [];
type PmfMatch = { id: string; invoice_entity_id: string; matched_amount: number; currency: string; note: string | null; created_at: string };
type PmfEntry = { id: string; source: 'invoice' | 'advance' | 'manual'; entry_ref: string; entry_date: string; amount: number; currency: string; description: string | null; matched_total: number; matched_count: number; status: 'matched' | 'partial' | 'unmatched'; matches: PmfMatch[]; created_at: string };
let pmfEntries: PmfEntry[] = [];
const pmfEntryStatus = (e: PmfEntry): PmfEntry['status'] => (e.matched_total === 0 ? 'unmatched' : Math.abs(e.matched_total) >= Math.abs(e.amount) ? 'matched' : 'partial');
const pmfRecon = () => {
  const by: Record<string, { currency: string; entries: number; matched: number; partial: number; unmatched: number; total_amount: number; matched_amount: number; unmatched_amount: number }> = {};
  for (const e of pmfEntries) {
    const r = (by[e.currency] ??= { currency: e.currency, entries: 0, matched: 0, partial: 0, unmatched: 0, total_amount: 0, matched_amount: 0, unmatched_amount: 0 });
    r.entries += 1; r[e.status] += 1; r.total_amount += e.amount; r.matched_amount += e.matched_total; r.unmatched_amount += e.amount - e.matched_total;
  }
  const totals = { entries: pmfEntries.length, matched: pmfEntries.filter((e) => e.status === 'matched').length, partial: pmfEntries.filter((e) => e.status === 'partial').length, unmatched: pmfEntries.filter((e) => e.status === 'unmatched').length };
  return { available: true, as_of: null, base_currency: pmfSettings.base_currency, match_tolerance_pct: pmfSettings.match_tolerance_pct, require_invoice_match: pmfSettings.require_invoice_match, by_currency: Object.values(by), totals, unmatched_entries: pmfEntries.filter((e) => e.status === 'unmatched').slice(0, 50).map((e) => ({ id: e.id, entry_ref: e.entry_ref, entry_date: e.entry_date, amount: e.amount, currency: e.currency })) };
};
let fbud: { budgets: { currency: string; lines: { scope: 'site' | 'party'; ref: string; planned: number; note?: string }[] }; version: number } = { budgets: { currency: 'LYD', lines: [] }, version: 1 };
let perf = { thresholds: structuredClone(PERF_DEFAULT), version: 1 };
/** 0.15.9635 (migration 9635): whether a Google Maps API key is stored (the key itself is never kept here, only the flag). */
let mapGoogleKey = false;
let mapGoogleKeyVersion = 0;
const notificationIntelligence = { enabled: false, fatigue_cap_per_day: 50, collapse_window_minutes: 60, urgent_score_floor: 80, kind_weights: { security_alert: 90, approval_due: 70, task_rejected: 60, no_holder: 65, sla_negative_duration: 75 } as Record<string, number>, role_weights: { admin: 5, member: 0 } as Record<string, number>, deadline_window_hours: 72, deadline_boost: 20, fatigue_cap_by_role: {} as Record<string, number>, smart_send_time_enabled: false, quiet_start_hour: 22, quiet_end_hour: 7, send_step_minutes: 30, max_defer_hours: 12, conflict_notify_owner: false, conflict_dedupe_window_hours: 24, version: 1, updated_at: null as string | null };
let PC = { enabled: false, version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
let scoreCfg = { weights: { schedule: 25, quality: 25, snags: 10, delays: 10, cost_of_delay: 10, completed_work: 10, compliance: 5, responsiveness: 5 } as Record<string, number>, adjust_bound: 10 as number, delay_ceiling: 30, grace_days: 7, cost_ceiling_pct: 10, version: 1 };
let scoreAdj: { points: number; reason: string } | null = null;
// K8 custom factors and K7 frozen months (migrations 1180, 1181)
interface CF { code: string; label_en: string; label_ar: string; measure: string; good: number; bad: number; weight: number; party_types: string[]; enabled: boolean }
const MEASURES = ['snags_overdue_pct', 'snags_returned_pct', 'quality_fail_pct', 'orders_open_pct', 'tasks_late_pct', 'late_days', 'issue_delay_days', 'sites_started_in_time_pct', 'avg_days_access_to_start', 'avg_days_assigned_to_access'];
let customF: { factors: CF[]; version: number } = { factors: [], version: 1 };
let frozen: { period: string; total: number; rank: number; rank_of: number }[] = [{ period: '2026-10', total: 70, rank: 1, rank_of: 1 }];
const scoreOf = () => {
  const values: Record<string, number | null> = { schedule: 80, quality: 90, snags: 100, delays: 80, cost_of_delay: null, completed_work: 100, compliance: 100, responsiveness: 75 };
  const used = Object.entries(values).filter(([, x]) => x !== null);
  const sum = used.reduce((a, [k]) => a + (scoreCfg.weights[k] ?? 0), 0);
  const base = Math.round(used.reduce((a, [k, x]) => a + (x as number) * (scoreCfg.weights[k] ?? 0), 0) / sum);
  return {
    party_id: '11111111-1111-4111-8111-111111111101', name: 'Delta Build', total: Math.max(0, Math.min(100, base + (scoreAdj?.points ?? 0))), base, manual: !!scoreAdj, adjustment: scoreAdj,
    factors: [...(Object.entries(values).map(([factor, value]) => ({ factor, weight: scoreCfg.weights[factor] ?? 0, value, source: value === null ? 'none' : 'computed', used_weight: value === null ? 0 : Math.round(((scoreCfg.weights[factor] ?? 0) * 1000) / sum) / 10 }))), ...customF.factors.filter((c) => c.enabled).map((c) => ({ factor: c.code, weight: c.weight, value: 60, source: 'custom', used_weight: c.weight, label_en: c.label_en, label_ar: c.label_ar }))],
    flow: { tasks: 10, late_tasks: 2, late_days: 6, sites: 4, started_in_time: 3, avg_days_access_to_start: 4.5, avg_days_assigned_to_access: 9, po_value: null, rate_per_day: null, currency: null, delay_cost: null },
  };
};
/** The files and exports limits (contract 0.15.2771): the setting files.limits; the defaults are the former code values. */
const FL_RANGES = { company_file_max_mb: { default: 25, min: 1, max: 200 }, media_export_max_items: { default: 1000, min: 10, max: 5000 }, presence_minutes: { default: 5, min: 1, max: 60 }, finance_scan_max_rows: { default: 200, min: 50, max: 5000 } };
let enginesState = { import: { enabled: true, paste_max_rows: 5000, inbox_enabled: true }, export: { enabled: true, notify_on_done: true, retention_days: 7 }, templates: { enabled: true, render_preview: true, sanitize_html: true }, version: 0, can_edit: true };
let flState = { company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200, version: 0, updated_at: null as string | null, updated_by: null };
let cmPushKeys = { apns_configured: false, fcm_configured: false, apns_env_configured: false, fcm_env_configured: false, updated_at: null as string | null, can_edit: true }; // 9732 push keys, write-only
let cmState = { ...structuredClone(CONNECT_MOBILE_SEED), kill_switch: false, offline_enabled: true, offline_conflict_rule: { rule: 'manual_review', autoResolve: false, keepBothVersions: true, notifyOnConflict: true }, bearer_write_enabled: false, max_devices_per_user: 3, push_enabled: true, push_bundle_id: 'app.sham.connect', push_apns_enabled: false, push_fcm_enabled: false, push_apns_sandbox: false, push_apns_team_id: '', push_apns_key_id: '', push_fcm_project_id: '', version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null }; // 9732 Connect Mobile full contract
let mcState = { enabled: false, version: 0, updated_at: null as string | null, updated_by: null as unknown };
const flEnv = [{ key: 'SHAM_IMPORT_MAX_BYTES', value: 5242880, source: 'default' }, { key: 'SHAM_IMPORT_MAX_UNCOMPRESSED_BYTES', value: 52428800, source: 'default' }, { key: 'SHAM_IMPORT_MAX_ROWS', value: 2000, source: 'default' }];

/** The schedules (contract 0.15.2772): the setting jobs.hours; the defaults are the former code hours. */
const SC_DEFAULTS = { daily: 2, storage_purge: 3, malware_rescan: 4, integrity: 3 };
const SC_RUN = ['daily', 'notification_policy', 'storage_purge', 'malware_rescan', 'integrity'];
let scState = { ...SC_DEFAULTS, version: 0, updated_at: null as string | null, updated_by: null };
const scOut = () => ({ ...scState, defaults: SC_DEFAULTS, run_now: SC_RUN, enabled: true });

const PERF_ROWS = [
  { party_id: '11111111-1111-4111-8111-111111111101', name: 'Delta Build', type: 'cw_contractor', delay_days: 42, issues_total: 5, issues_open: 2,
    snags: { total: 10, open: 4, overdue: 3, overdue_pct: 30, overdue_level: 'red' as const, returned: 2, returned_pct: 20, returned_level: 'amber' as const },
    quality: { total: 8, failed: 1, fail_pct: 12.5, fail_level: 'amber' as const }, orders: { total: 6, open: 3 },
    contract: { active: 1, end_date: '2027-01-10', days_left: 45, level: 'amber' as const }, level: 'red' as const },
  { party_id: '11111111-1111-4111-8111-111111111102', name: 'Omega Works', type: 'cw_contractor', delay_days: 0, issues_total: 1, issues_open: 0,
    snags: { total: 2, open: 0, overdue: 0, overdue_pct: 0, overdue_level: 'insufficient' as const, returned: 0, returned_pct: 0, returned_level: 'insufficient' as const },
    quality: { total: 0, failed: 0, fail_pct: null, fail_level: 'insufficient' as const }, orders: { total: 1, open: 0 },
    contract: { active: 1, end_date: '2027-09-01', days_left: 279, level: 'ok' as const }, level: 'ok' as const },
];

/** GET /reports/gecol-hlc-counts (contract 0.15.84): demo numbers only. */
const GECOL_HLC_COUNTS = {
  as_of: '2026-11-26T12:00:00.000Z',
  gecol: { total: 5, with_pr_no: 3, with_request_date: 4, by_state: [{ state: 'approved', count: 3 }, { state: 'entry', count: 2 }] },
  hlc: { total: 4, linked_to_procurement: 2, not_linked: 2, by_state: [{ state: 'approved', count: 2 }, { state: 'entry', count: 2 }] },
  procurement: { total: 6, by_scope_state: [{ scope: 'CW', state: 'approved', count: 3 }, { scope: 'HLC', state: 'approved', count: 2 }, { scope: null, state: 'entry', count: 1 }] },
  sites: { with_gecol_scope: 5, with_hlc_scope: 4 },
};

/** The field rules of PUT /settings/contractor-rules (admin_save_contractor_rules of migration 0061). Exported for unit tests. */
export function validateContractorRules(b: Record<string, unknown>) {
  const errs: { path: string; code: string }[] = [];
  const LISTS = ['recipient_roles', 'cw_delivery_scopes', 'internal_team_types', 'closed_order_statuses'];
  for (const k of Object.keys(b)) if (![...LISTS, 'safety_cert_lead_days', 'reason'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
  if (!int(b.safety_cert_lead_days, 0, 365)) errs.push({ path: '/safety_cert_lead_days', code: 'out_of_range' });
  for (const k of LISTS) {
    const v = b[k];
    if (!Array.isArray(v) || v.length > 30 || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 60)) errs.push({ path: `/${k}`, code: 'invalid' });
  }
  const scopes = new Set(SM().scopes.map((s) => s.scope));
  if (Array.isArray(b.cw_delivery_scopes) && (b.cw_delivery_scopes as string[]).some((s) => !scopes.has(String(s).trim()))) errs.push({ path: '/cw_delivery_scopes', code: 'unknown_scope' });
  return errs;
}
const isAdmin = () => viewer()?.key === 'pm';
const targetPolicy: { manual_override: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { manual_override: false, version: 1, updated_at: null, updated_by: null };
const targetPolicyView = () => ({ ...targetPolicy, can_edit: isAdmin() });
type FieldFormsBody = { code: string; name_en: string; name_ar: string; enabled: boolean; signature: boolean; quality?: Record<string, unknown>; fields: { key: string; label_en: string; label_ar: string; type: string; required: boolean; options: string[]; photo?: string; qc?: { kind: string; severity: string; on_fail: string; blocking: boolean; optional?: boolean; measurement?: { unit: string; min?: number | null; max?: number | null; required: boolean } | null; comment_required_on_fail?: boolean; snag_type_code?: string; snag_scope?: string; ncr_stage?: string; ncr_target_days?: number } }[] }[];
const qcQualityOk = (q: Record<string, unknown> | undefined): boolean => q === undefined || (typeof q === 'object' && q !== null && !Array.isArray(q)
  && Object.keys(q).every((k) => ['enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'decision_sla_days', 'sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision'].includes(k))
  && ['enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision'].every((k) => q[k] === undefined || typeof q[k] === 'boolean')
  && (q.decision_sla_days === undefined || (Number.isInteger(q.decision_sla_days) && (q.decision_sla_days as number) >= 0 && (q.decision_sla_days as number) <= 365))
  && ['sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed'].every((k) => q[k] === undefined || (Number.isInteger(q[k]) && (q[k] as number) >= 0 && (q[k] as number) <= 100)));
const formKindOk = (f: FieldFormsBody[number]): boolean => /^[a-z0-9_]{2,30}$/.test(f.code) && !!f.name_en?.trim() && typeof f.enabled === 'boolean' && typeof f.signature === 'boolean' && qcQualityOk(f.quality) && Array.isArray(f.fields) && f.fields.length <= 30
  && new Set(f.fields.map((x) => x.key)).size === f.fields.length
  && f.fields.every((x) => /^[a-z0-9_]{2,30}$/.test(x.key) && !!x.label_en?.trim() && ['text', 'longtext', 'number', 'yesno', 'choice', 'check'].includes(x.type) && typeof x.required === 'boolean' && (x.photo === undefined || (['none', 'optional', 'required'].includes(x.photo) && (x.photo === 'none' || x.type === 'check'))) && (x.qc === undefined || (x.type === 'check' && (x.required || x.qc.optional === true) && !(x.qc.optional && x.qc.severity === 'critical') && x.photo === 'required' && ['kcp', 'smart_qc'].includes(x.qc.kind) && ['critical', 'major', 'minor'].includes(x.qc.severity) && ['none', 'snag', 'ncr', 'snag_ncr'].includes(x.qc.on_fail) && typeof x.qc.blocking === 'boolean' && (!['snag', 'snag_ncr'].includes(x.qc.on_fail) || (/^[A-Z][A-Z0-9_]{1,30}$/.test(x.qc.snag_type_code ?? '') && ['CW', 'TE'].includes(x.qc.snag_scope ?? ''))) && (!['ncr', 'snag_ncr'].includes(x.qc.on_fail) || (['CW QC', 'TE QC', 'CW PAC', 'CW FAC', 'TE PAC', 'TE FAC'].includes(x.qc.ncr_stage ?? '') && Number.isInteger(x.qc.ncr_target_days) && (x.qc.ncr_target_days ?? -1) >= 0 && (x.qc.ncr_target_days ?? 366) <= 365)))) && Array.isArray(x.options) && (x.type === 'choice' ? x.options.length >= 2 && x.options.length <= 20 : x.options.length === 0));

/** ISDP-05 mock QC: the points of a submission are pinned on the row at
 *  submit (like field_form_qc_points), so a decision persists and a later
 *  template edit never rewrites a submitted point. */
type QcKind = FieldFormsBody[number];
const qcQuality = (kind: QcKind | undefined): Record<string, unknown> => ({
  enabled: true, independent_approver: true, require_task: false, require_work_order: false,
  require_acceptance: false, decision_sla_days: 3, sample_rate_pct: 100, min_pass_rate_pct: 0,
  max_critical_failed: 0, ai_draft_enabled: false, notify_on_submit: true, notify_on_decision: true,
  ...(kind?.quality ?? {}),
});
const qcBucket = (seed: string, key: string): number => {
  let h = 0; const text = `${seed}:${key}`;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 100;
  return h;
};
const qcFailed = (f: QcKind['fields'][number], answers: Record<string, unknown>): boolean => {
  const mv = answers[`${f.key}__measurement`];
  const m = f.qc?.measurement;
  return answers[f.key] === false || (!!m && typeof mv === 'number'
    && ((m.min != null && mv < m.min) || (m.max != null && mv > m.max)));
};
function buildQcPoints(kind: QcKind, row: Pick<FieldFormRow, 'answers' | 'links' | 'client_id' | 'submitted_at'>): FieldFormQcPointRec[] {
  const q = qcQuality(kind);
  const rate = typeof q.sample_rate_pct === 'number' ? q.sample_rate_pct : 100;
  return kind.fields.filter((f) => f.qc).map((f) => {
    const v = row.answers[f.key];
    const sampled = typeof v === 'boolean' || rate >= 100 || f.qc!.severity === 'critical' || f.qc!.blocking
      || (rate > 0 && qcBucket(row.client_id, f.key) < rate);
    const skipped = !sampled || (typeof v !== 'boolean' && f.qc!.optional === true);
    const mv = row.answers[`${f.key}__measurement`];
    const cv = row.answers[`${f.key}__comment`];
    const result = skipped ? 'skipped' as const : (qcFailed(f, row.answers) ? 'fail' as const : 'pass' as const);
    return {
      key: f.key, kind: f.qc!.kind, severity: f.qc!.severity, blocking: f.qc!.blocking,
      result, status: skipped ? 'skipped' as const : 'pending' as const,
      followup: result === 'fail' ? f.qc!.on_fail : 'none',
      measurement: typeof mv === 'number' && Number.isFinite(mv) ? mv : null,
      measurement_unit: f.qc!.measurement?.unit ?? null,
      comment: typeof cv === 'string' && cv.trim() ? cv.trim().slice(0, 1000) : null,
      sampled,
      task_id: row.links?.task_id ?? null, work_order_ref: row.links?.work_order_ref ?? null,
      acceptance_record_id: row.links?.acceptance_record_id ?? null,
      rework_of_submission_id: row.links?.rework_of_submission_id ?? null,
      snag_id: null, ncr_record_id: null,
      decided_by: null, decided_at: null, decision_note: null, submitted_at: row.submitted_at,
    };
  });
}
function qcPointsOf(row: FieldFormRow): FieldFormQcPointRec[] {
  if (!row.qc_points) {
    const kind = fieldForms().forms.find((f) => f.code === row.form_code) as QcKind | undefined;
    row.qc_points = kind ? buildQcPoints(kind, row) : [];
  }
  return row.qc_points;
}
function qcOverallOf(points: FieldFormQcPointRec[], kind: QcKind | undefined): { state: string; acceptance_blocked: boolean } {
  const q = qcQuality(kind);
  const seen = points.filter((x) => x.result !== 'skipped' && x.status !== 'skipped');
  const passRate = seen.length ? (seen.filter((x) => x.result === 'pass').length / seen.length) * 100 : 100;
  const limits = passRate < (typeof q.min_pass_rate_pct === 'number' ? q.min_pass_rate_pct : 0)
    || seen.filter((x) => x.severity === 'critical' && x.result === 'fail').length
      > (typeof q.max_critical_failed === 'number' ? q.max_critical_failed : 0);
  const blockingOpen = seen.some((x) => x.blocking && x.status !== 'approved');
  if (seen.some((x) => x.status === 'rework')) return { state: 'rework', acceptance_blocked: true };
  if (seen.some((x) => x.status === 'rejected' || x.result === 'fail')) {
    return { state: seen.some((x) => x.status === 'pending') ? 'pending' : 'rejected', acceptance_blocked: blockingOpen || limits };
  }
  if (seen.length && seen.every((x) => x.status === 'approved')) return { state: 'approved', acceptance_blocked: limits };
  return { state: 'pending', acceptance_blocked: blockingOpen || limits };
}
function qcStateOf(row: FieldFormRow) {
  const kind = fieldForms().forms.find((f) => f.code === row.form_code) as QcKind | undefined;
  const points = qcPointsOf(row);
  return {
    id: row.id, form_code: row.form_code, site_id: row.site_id,
    executor_id: row.submitted_by?.id ?? null, submitted_at: row.submitted_at,
    quality: kind?.quality ?? {}, points, overall: qcOverallOf(points, kind),
  };
}
const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));
const fields = (...errors: { path: string; code: string }[]) => problem(422, 'validation_failed', 'Validation failed', { errors });
const reasonErr = (r?: string) => ((r ?? '').trim().length < 3 || (r ?? '').length > 1000 ? fields({ path: '/reason', code: 'required' }) : null);
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
type SvItem = { group: string; key: string; kind: 'int' | 'int_list' | 'bool' | 'enum'; min?: number; max?: number; min_items?: number; max_items?: number; values?: string[]; default: number | number[] | boolean | string };
const SV_CATALOGUE: SvItem[] = [
  { group: 'timing', key: 'invitations.expiry_hours', kind: 'int', min: 1, max: 720, default: 72 },
  { group: 'timing', key: 'drafts.retention_days', kind: 'int', min: 1, max: 365, default: 30 },
  { group: 'timing', key: 'dashboard.snapshot_catchup_days', kind: 'int', min: 1, max: 31, default: 7 },
  { group: 'timing', key: 'mail.retry_minutes', kind: 'int_list', min: 1, max: 1440, min_items: 1, max_items: 10, default: [1, 5, 15, 60, 240] },
  { group: 'knowledge', key: 'knowledge.page_size', kind: 'int', min: 5, max: 50, default: 20 },
  { group: 'knowledge', key: 'knowledge.only_approved', kind: 'bool', default: true },
  { group: 'backup', key: 'backup.drive_upload_enabled', kind: 'bool', default: false },
  { group: 'backup', key: 'backup.drive_keep_copies', kind: 'int', min: 1, max: 60, default: 7 },
  { group: 'pmo', key: 'pmo.benefit_review_cadence_months', kind: 'int', min: 1, max: 36, default: 3 },
  { group: 'pmo', key: 'pmo.benefit_plan_required', kind: 'bool', default: false },
  { group: 'pmo', key: 'pmo.negative_benefits_enabled', kind: 'bool', default: false },
  { group: 'pmo', key: 'pmo.negative_benefit_mitigation_required', kind: 'bool', default: false },
  { group: 'pmo', key: 'pmo.benefit_owner_after_closure_required', kind: 'bool', default: false },
  { group: 'pmo', key: 'pmo.benefit_post_closure_review_months', kind: 'int', min: 1, max: 120, default: 24 },
  { group: 'search_engine', key: 'search_engine.enabled', kind: 'bool', default: false },
  { group: 'search_engine', key: 'search_engine.fuzzy_enabled', kind: 'bool', default: true },
  { group: 'search_engine', key: 'search_engine.max_results', kind: 'int', min: 1, max: 200, default: 50 },
  { group: 'search_engine', key: 'search_engine.min_query_length', kind: 'int', min: 1, max: 20, default: 2 },
  { group: 'scoring_engine', key: 'scoring_engine.enabled', kind: 'bool', default: false },
  { group: 'scoring_engine', key: 'scoring_engine.min_coverage_pct', kind: 'int', min: 0, max: 100, default: 0 },
  { group: 'scoring_engine', key: 'scoring_engine.history_retention_days', kind: 'int', min: 0, max: 3650, default: 0 },
  { group: 'contract_engine', key: 'contract_engine.enabled', kind: 'bool', default: false },
  { group: 'contract_engine', key: 'contract_engine.strict_unknown_fields', kind: 'bool', default: true },
  { group: 'label_engine', key: 'label_engine.enabled', kind: 'bool', default: false },
  { group: 'label_engine', key: 'label_engine.require_arabic', kind: 'bool', default: false },
  { group: 'attachment_engine', key: 'attachment_engine.enabled', kind: 'bool', default: false },
  { group: 'attachment_engine', key: 'attachment_engine.quarantine_until_scan', kind: 'bool', default: false },
  { group: 'attachment_engine', key: 'attachment_engine.default_retention_days', kind: 'int', min: 0, max: 36500, default: 0 },
];
const svState = { version: 0, values: {} as Record<string, unknown> };
const svOut = (group: string) => {
  const items = SV_CATALOGUE.filter((c) => c.group === group);
  if (!items.length) return null;
  return { group, version: svState.version, items: items.map((c) => ({ ...c, group: undefined, value: svState.values[c.key] ?? c.default, is_set: c.key in svState.values })), updated_at: null, updated_by: null };
};
const ver = (req: Request, v: number) => { const h = req.headers.get('If-Match'); return h && Number(h.replace(/"/g, '')) !== v ? problem(412, 'precondition_failed', 'Changed by someone else; reload') : null; };
/** Settings > Data > Backup (audit P14 gap 12): read-only status; the Drive copy is off by default and has never run in the mock. */
/** Storage driver change requests (P15 gap #13, migration 9637): the mock keeps the local-disk status and the requests in memory. */
const sdStatus = { driver: 'local', variant: 'local', endpoint: null, bucket: null, region: null, local_dir: './storage', access_key_set: false, secret_key_set: false, configured_from: 'local', switchable_at_runtime: true, valid: true, problems: [] };
interface SdReq { id: string; requested_driver: 'local' | 's3'; endpoint: string | null; bucket: string | null; region: string | null; local_dir: string | null; reason: string; status: 'pending' | 'applied' | 'withdrawn'; created_at: string; requested_by: string; requester_name: string; decided_by: string | null; decider_name: string | null; decided_at: string | null; decision_reason: string | null; applied_by: string | null; applier_name: string | null; applied_at: string | null; row_version: number }
const sdRequests: SdReq[] = [];
let sdSeq = 0;
const sdTargetErrs = (b: Record<string, unknown>): { path: string; code: string }[] => {
  const errs: { path: string; code: string }[] = [];
  const str = (k: string) => (typeof b[k] === 'string' && (b[k] as string).trim() !== '' ? (b[k] as string).trim() : null);
  const driver = b.driver, endpoint = str('endpoint'), bucket = str('bucket'), region = str('region'), localDir = str('local_dir');
  if (driver !== 'local' && driver !== 's3') errs.push({ path: '/driver', code: 'invalid' });
  else if (driver === 's3') {
    if (!endpoint || !/^https?:\/\//.test(endpoint)) errs.push({ path: '/endpoint', code: 'invalid' });
    if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) errs.push({ path: '/bucket', code: 'invalid' });
    if (region && !/^[a-z]{2}-[a-z]+-[0-9]+$/.test(region)) errs.push({ path: '/region', code: 'invalid' });
    if (localDir) errs.push({ path: '/local_dir', code: 'invalid' });
  } else {
    if (endpoint) errs.push({ path: '/endpoint', code: 'invalid' });
    if (bucket) errs.push({ path: '/bucket', code: 'invalid' });
    if (region) errs.push({ path: '/region', code: 'invalid' });
  }
  return errs;
};
let spState = { download_link_ttl_minutes: 15, download_link_one_time: false, auto_delete_enabled: false, retention_days: 0, purge_batch: 200, version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null, ranges: { download_link_ttl_minutes: [1, 1440], retention_days: [0, 3650], purge_batch: [1, 1000] } };
let storageState = { enabled: false, endpoint: '', bucket: '', region: 'us-east-1', access_key: '', has_secret: false,
  version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null,
  effective: { driver: 'local' as string, source: 'local' as string, bucket: null as string | null, endpoint: null as string | null } };
let backupActState = { enabled: false, destination: 'local' as string, schedule_hour: 2, retention_copies: 14,
  endpoint: '', bucket: '', region: 'us-east-1', access_key: '', has_secret: false, version: 0,
  updated_at: null as string | null, updated_by: null as string | null,
  last_run: null as Record<string, unknown> | null, last_restore: null as Record<string, unknown> | null,
  restore_drill_available: true, restore_drill_detail: 'The application database role may create the isolated scratch database the restore drill needs.' };
const archiveState = [
  { domain: 'notifications', enabled: false, retention_days: 365, archive_before_delete: true, legal_hold: false, schedule_enabled: false, schedule_hour: 3, version: 1, updated_at: null as string | null, updated_by: null as string | null, last_run: null as Record<string, unknown> | null, archived_total: 0 },
  { domain: 'mail', enabled: false, retention_days: 90, archive_before_delete: true, legal_hold: false, schedule_enabled: false, schedule_hour: 3, version: 1, updated_at: null as string | null, updated_by: null as string | null, last_run: null as Record<string, unknown> | null, archived_total: 0 },
  { domain: 'audit', enabled: false, retention_days: 365, archive_before_delete: true, legal_hold: false, schedule_enabled: false, schedule_hour: 3, version: 1, updated_at: null as string | null, updated_by: null as string | null, last_run: null as Record<string, unknown> | null, archived_total: 0 },
];
const backupView = () => ({
  version: 0,
  drive: { enabled: false, keep_copies: 7, updated_at: null, updated_by: null },
  base: {
    schedule: [
      { name: 'sham-db-basebackup', when: 'Daily 02:00', run: 'db-backup.sh full', optional: false, source: 'infra' },
      { name: 'sham-db-basebackup-weekly', when: 'Sunday 02:10', run: 'db-backup.sh weekly', optional: true, source: 'infra' },
      { name: 'sham-db-basebackup-monthly', when: 'Day 1 of the month 02:20', run: 'db-backup.sh monthly', optional: true, source: 'infra' },
      { name: 'sham-db-dump', when: 'Daily 03:00', run: 'db-dump.sh (restic)', optional: true, source: 'infra' },
      { name: 'sham-db-check', when: 'Every 15 minutes', run: 'db-backup-check.sh', optional: false, source: 'infra' },
    ],
    retention_full: { daily: 14, weekly: 8, monthly: 12, source: 'infra' },
    objectives: { rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5, source: 'infra' },
    last_success: { at: '2026-10-25T00:05:00.000Z', mode: 'full', type: 'full', repos: '1', source: 'infra' },
    last_job: { name: 'db_basebackup', started_at: '2026-10-25T00:00:00.000Z', finished_at: '2026-10-25T00:05:00.000Z', outcome: 'ok', error: null },
    within_24h: true,
  },
  drive_copy: {
    last_job: null,
    last_log_at: null,
    ever_succeeded: false,
    provisioning: 'never_run',
    required: [
      { code: 'folder', env: 'DB_DRIVE_FOLDER_ID' },
      { code: 'sa_key', env: 'DB_DRIVE_SA_KEY_FILE' },
      { code: 'enc_key', env: 'DB_DRIVE_ENC_KEY_FILE' },
      { code: 'tmp', env: 'DB_DRIVE_TMP' },
    ],
  },
  alerts: { missing_window_hours: 24, missing_rule: 'backup_missing', late_rule: 'backup_late', check_every_hours: 6 },
});
const SC_SCOPES = ['system', 'global', 'project', 'user', 'device'];
const scRows: { key: string; scope: string; owner: string | null; value: unknown; updated_at: string }[] = [];

/** Settings registry mock (9642): the three cards' keys with their declarations, defaults unchanged. */
interface RegItem { key: string; group: string; kind: string; default: unknown; value: string; current_value: unknown; is_set: boolean; value_version: number; owner_door: string; screen: string; description: string; scopes: string[]; validation: Record<string, unknown>; editor: { control: string; section: string; label_en: string; label_ar: string; order: number }; audit_policy: { reason_required: boolean; step_up: boolean; confirm: boolean }; consumers: { surface: string; route: string; en: string; ar: string }[]; sensitive: boolean; layers: unknown[]; updated_at: string | null; updated_by_name: string | null }
const regSeed = (): RegItem[] => [
  { key: 'require_mfa', group: 'security', kind: 'bool', default: false, value: 'false', current_value: false, is_set: false, value_version: 0, owner_door: 'auth_mfa_required', screen: '/settings/passkeys', description: 'MFA is required at sign-in and step-up. Off until IT enables MFA.', scopes: ['global'], validation: {}, editor: { control: 'switch', section: 'security/passkeys', label_en: 'Require MFA at sign-in', label_ar: 'اشتراط التحقق بخطوتين عند تسجيل الدخول', order: 90 }, audit_policy: { reason_required: true, step_up: true, confirm: true }, consumers: [{ surface: 'web', route: '/admin/settings/security/passkeys', en: 'Sign-in MFA requirement', ar: 'اشتراط التحقق بخطوتين عند الدخول' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
  { key: 'notify_admins.cooldown_minutes', group: 'notifications', kind: 'int', default: 60, value: '60', current_value: 60, is_set: false, value_version: 0, owner_door: 'me_notify_admins', screen: '/settings/notification-policy', description: 'Minutes between two notify-admins requests of one user (1 to 1440).', scopes: ['global'], validation: { min: 1, max: 1440 }, editor: { control: 'number', section: 'alerts/policy', label_en: 'Notify-admins cooldown (minutes)', label_ar: 'فترة انتظار إشعار المسؤولين (دقائق)', order: 90 }, audit_policy: { reason_required: true, step_up: false, confirm: false }, consumers: [{ surface: 'web', route: '/admin/settings/alerts/policy', en: 'Notify-admins cooldown', ar: 'فترة انتظار إشعار المسؤولين' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
  { key: 'imports.master_order_status_derived', group: 'imports', kind: 'object', default: { open: 'Active', completed: 'Completed', completion_field: null }, value: '{"open":"Active","completed":"Completed","completion_field":null}', current_value: { open: 'Active', completed: 'Completed', completion_field: null }, is_set: false, value_version: 0, owner_door: 'settings_guarded_keys', screen: '/settings/imports', description: 'The derived order status of a master import (open/completed).', scopes: ['global'], validation: { required_keys: ['open', 'completed', 'completion_field'] }, editor: { control: 'json', section: 'data/imports', label_en: 'Master import derived order status', label_ar: 'حالة الطلب المشتقة في استيراد الماستر', order: 90 }, audit_policy: { reason_required: true, step_up: false, confirm: true }, consumers: [{ surface: 'web', route: '/admin/settings/data/imports', en: 'Master import derivation', ar: 'اشتقاق استيراد الماستر' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
];
const regItems: RegItem[] = regSeed();
export const resetRegItems = () => { regItems.splice(0, regItems.length, ...regSeed()); };
const regBody = () => ({ items: regItems, version: 1, total: regItems.length, no_screen: 0, unverified: 0 });
const scOwner = (scope: string, project?: string | null, user?: string | null, device?: string | null) => (scope === 'project' ? project || null : scope === 'user' ? user || null : scope === 'device' ? device || null : null);
/** PMO-13 (decision PMO-D01): the PMO type, starting in controlling, with the governance of each type. */
const PMO_TYPE_VALUES = ['supportive', 'controlling', 'directive', 'strategic'];
type PmoType = 'supportive' | 'controlling' | 'directive' | 'strategic';
const PMO_TYPE_GOV: Record<PmoType, { type: PmoType; approval_routing: string; compliance_mandatory: boolean; direct_management: boolean; decision_rights: string; gates_features: boolean; gates_settings: boolean }> = {
  supportive: { type: 'supportive', approval_routing: 'project', compliance_mandatory: false, direct_management: false, decision_rights: 'project', gates_features: false, gates_settings: false },
  controlling: { type: 'controlling', approval_routing: 'pmo_approval', compliance_mandatory: true, direct_management: false, decision_rights: 'pmo', gates_features: false, gates_settings: false },
  directive: { type: 'directive', approval_routing: 'pmo_decides', compliance_mandatory: true, direct_management: true, decision_rights: 'pmo', gates_features: false, gates_settings: false },
  strategic: { type: 'strategic', approval_routing: 'portfolio_board', compliance_mandatory: true, direct_management: false, decision_rights: 'portfolio_board', gates_features: false, gates_settings: false },
};
let pmoTypeState: { type: PmoType; version: number; source: 'global' | 'default' } = { type: 'controlling', version: 0, source: 'default' };
let pmoLimitsState = { version: 0, enabled: false,
  financial_delegation: { enabled: false, currency: 'LYD', bands: { project_manager: 0, programme_manager: 0, pmo: 0, portfolio_board: 0 }, require_second_approver_above: null as number | null },
  tolerances: { enabled: false, cost_pct: 10, schedule_days: 30, scope_pct: 5, benefit_pct: 10, escalate_to: 'pmo' },
  risk: { enabled: false, appetite: 'low', max_single_exposure: 0, reserve_pct: 0, reserve_release_requires: 'pmo' } };
const pmoTypeView = () => ({ type: pmoTypeState.type, governance: PMO_TYPE_GOV[pmoTypeState.type], source: pmoTypeState.source, types: PMO_TYPE_VALUES.map((v) => PMO_TYPE_GOV[v as PmoType]), can_edit: isAdmin(), governance_limits: pmoLimitsState });
const ref = (e: string) => ({ id: uid(e), display_name: byId(e).name_en, employee_id: e });
const me = () => ref(viewer()!.employee_id!);
const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
const int = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const headerAliases: { register: string; template_header: string; alias: string; label: string; is_active: boolean }[] = [{ register: 'acquisition', template_header: 'Candidate', alias: 'candidate name', label: 'Candidate Name', is_active: true }];
const body = async <T,>(r: Request) => ((await r.json().catch(() => ({}))) ?? {}) as T;

// ---- 0.2.6 helpers: rule sets and weight sets
const slaOut = ({ _rev, ...x }: SlaSetRec): SlaRuleSet => (void _rev, x);
const slaSummary = ({ rules, ...x }: SlaRuleSet) => (void rules, ((s) => { delete (s as { _rev?: number })._rev; return s; })({ ...x }));
const wOut = ({ _rev, ...x }: WeightRec): WeightSet => (void _rev, x);
const canon = (rules: SlaTaskRule[]) => [...rules].sort((a, b) => a.task_code.localeCompare(b.task_code)).map((r) => ({ ...r, overrides: r.overrides ?? [] }));
const wCanon = (w: WeightSet) => w.activities.map((a) => ({ c: a.code, w: a.weight, n: a.name_en, na: a.name_ar ?? null, i: a.items.map((i) => [i.code, i.weight, i.name_en, i.name_ar ?? null, i.unit ?? null, i.measure_rule ?? null]) }));

/** Effective date rules shared by the previews and the publishes: required, not in the past (Africa/Tripoli), after the latest published version. */
function dateErrs(d: string | undefined, kind: 'sla' | 'weights', code?: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d ?? '')) return [{ path: '/effective_date', code: 'required' }];
  if (d! < tripoliToday()) return [{ path: '/effective_date', code: 'effective_date_in_past' }];
  const last = (kind === 'sla' ? C().slaSets : C().weightSets.filter((w) => w.code === code)).filter((s) => s.status === 'published').map((s) => s.effective_from!).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).pop();
  return last && d! <= last ? [{ path: '/effective_date', code: 'effective_date_not_after_current' }] : [];
}

/** The comparison form of a name (p4b_norm of migration 0061): lower case, spaces and punctuation removed. */
let reminderDays = 14;
const calEngine = { enabled: false, version: 1 };
const specNorm = (s: string) => s.trim().toLowerCase().replace(/[\s\p{P}]+/gu, '');
type Cat = TeamSpecialization & { is_active?: boolean };
/** A name (code, label or alias) as its catalogue code. */
export function resolveSpec(catalogue: Cat[], name: string): string | null {
  const n = specNorm(name);
  if (!n) return null;
  return catalogue.find((c) => [c.code, c.label_en, c.label_ar ?? '', ...(c.aliases ?? [])].some((x) => x && specNorm(x) === n))?.code ?? null;
}
/** A new code from a new name (as admin_save_team_scope_match). */
const newSpecCode = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+/, '').replace(/([^_])_+$/, '$1').slice(0, 30);

/**
 * The field rules of PUT /settings/team-scope-match (admin_save_team_scope_match of migrations 0043 and 0061). Exported for unit tests.
 * Returns the errors and, when there are none, the resulting catalogue and rows.
 */
export function validateScopeMatch(b: Partial<TeamScopeMatchInput> & Record<string, unknown>, current: Cat[] = SM().catalogue as Cat[]) {
  const errs: { path: string; code: string }[] = [];
  for (const k of Object.keys(b)) if (!['reason', 'specializations', 'scopes', 'catalogue'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
  const cat: Cat[] = current.map((c) => ({ ...c, aliases: [...(c.aliases ?? [])] }));
  const codes: string[] = [];
  if (!Array.isArray(b.specializations)) errs.push({ path: '/specializations', code: 'required' });
  else b.specializations.forEach((x, i) => {
    const v = typeof x === 'string' ? x.trim() : '';
    if (!v || v.length > 60) { errs.push({ path: `/specializations/${i}`, code: 'invalid' }); return; }
    let code = resolveSpec(cat, v);
    if (!code && ['CW', 'TE'].includes(v.toUpperCase())) { errs.push({ path: `/specializations/${i}`, code: 'is_a_group' }); return; }
    if (!code) { code = newSpecCode(v) || `SPEC_${cat.length + 1}`; cat.push({ code, label_en: v, label_ar: null, group: null, groups: [], aliases: [], is_active: true }); }
    if (codes.includes(code)) errs.push({ path: `/specializations/${i}`, code: 'duplicate' });
    else codes.push(code);
  });
  (Array.isArray(b.catalogue) ? b.catalogue : []).forEach((e, i) => {
    const c = cat.find((x) => x.code === e.code);
    if (!c) { errs.push({ path: `/catalogue/${i}/code`, code: 'not_a_column' }); return; }
    c.label_en = e.label_en; if (e.label_ar !== undefined) c.label_ar = e.label_ar; if (e.groups !== undefined) { c.groups = [...new Set(e.groups)]; c.group = c.groups[0] ?? null; } else if (e.group !== undefined) { c.group = e.group; c.groups = e.group ? [e.group] : []; } if (e.aliases) c.aliases = e.aliases;
  });
  const owner = new Map<string, string>();
  for (const c of cat) for (const n of [c.code, c.label_en, c.label_ar ?? '', ...(c.aliases ?? [])].map(specNorm).filter(Boolean)) {
    if (owner.has(n) && owner.get(n) !== c.code) { errs.push({ path: '/catalogue', code: 'name_clash' }); break; }
    owner.set(n, c.code);
  }
  const seen = new Set<string>();
  const scopes: { scope: string; exempt: boolean; allowed: string[]; allowed_groups: ('CW' | 'TE')[] }[] = [];
  if (!Array.isArray(b.scopes)) errs.push({ path: '/scopes', code: 'required' });
  else b.scopes.forEach((row, i) => {
    const v = typeof row?.scope === 'string' ? row.scope.trim() : '';
    if (!v || v.length > 60) errs.push({ path: `/scopes/${i}/scope`, code: 'invalid' });
    else if (seen.has(v)) errs.push({ path: `/scopes/${i}/scope`, code: 'duplicate' });
    seen.add(v);
    const allowed: string[] = [];
    if (!Array.isArray(row?.allowed)) errs.push({ path: `/scopes/${i}/allowed`, code: 'required' });
    else row.allowed.forEach((a, j) => {
      const c = typeof a === 'string' ? resolveSpec(cat, a) : null;
      if (!c || !codes.includes(c)) errs.push({ path: `/scopes/${i}/allowed/${j}`, code: 'unknown_specialization' });
      else allowed.push(c);
    });
    const groups = row?.allowed_groups ?? [];
    if (!Array.isArray(groups) || groups.some((g) => g !== 'CW' && g !== 'TE')) errs.push({ path: `/scopes/${i}/allowed_groups`, code: 'invalid' });
    scopes.push({ scope: v, exempt: row?.exempt ?? false, allowed: codes.filter((c) => allowed.includes(c)), allowed_groups: [...new Set(groups)].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) as ('CW' | 'TE')[] });
  });
  cat.forEach((c) => { c.is_active = codes.includes(c.code); });
  const ordered = [...codes.map((c) => cat.find((x) => x.code === c)!), ...cat.filter((c) => !codes.includes(c.code))];
  return Object.assign(errs, { result: { codes, catalogue: ordered, scopes } });
}
/** What decides eligibility (Q147): a change of it needs a step-up; labels do not. */
const matchRules = (m: { catalogue: Cat[]; scopes: unknown[] }) => JSON.stringify({ s: m.scopes, c: m.catalogue.filter((c) => c.is_active).map((c) => [c.code, c.group, c.aliases]).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) });

/** Closed-schema validation of SLA rule items; `min_exceeds_max` sits on the max_working_days path. Exported for unit tests. */
function validateSlaRules(rules: (SlaTaskRule & { __i?: number })[]) {
  const errs: { path: string; code: string }[] = [], seen = new Set<string>();
  const KEYS = ['task_code', 'min_working_days', 'max_working_days', 'start_event', 'calendar_code', 'overrides'], OKEYS = ['scenario', 'region_id', 'min_working_days', 'max_working_days'];
  rules.forEach((r, n) => {
    const i = r.__i ?? n, P = `/rules/${i}`;
    for (const k of Object.keys(r)) if (k !== '__i' && !KEYS.includes(k)) errs.push({ path: `${P}/${k}`, code: 'unknown_key' });
    if (!TASK_DEFS.some((t) => t.code === r.task_code)) errs.push({ path: `${P}/task_code`, code: 'unknown_task_code' });
    else if (seen.has(r.task_code)) errs.push({ path: `${P}/task_code`, code: 'duplicate_task_code' });
    seen.add(r.task_code);
    for (const k of ['min_working_days', 'max_working_days'] as const) if (!int(r[k], 0, 365)) errs.push({ path: `${P}/${k}`, code: 'out_of_range' });
    if (int(r.min_working_days, 0, 365) && int(r.max_working_days, 0, 365) && r.min_working_days > r.max_working_days) errs.push({ path: `${P}/max_working_days`, code: 'min_exceeds_max' });
    if (!START_EVENT_CODES.has(r.start_event)) errs.push({ path: `${P}/start_event`, code: 'unknown_start_event' });
    if (!CALENDAR_CODES.includes(r.calendar_code)) errs.push({ path: `${P}/calendar_code`, code: 'unknown_calendar' });
    const keys = new Set<string>();
    (r.overrides ?? []).forEach((o, j) => {
      const O = `${P}/overrides/${j}`;
      for (const k of Object.keys(o)) if (!OKEYS.includes(k)) errs.push({ path: `${O}/${k}`, code: 'unknown_key' });
      if (o.scenario === undefined && o.region_id === undefined) errs.push({ path: `${O}/scenario`, code: 'required' });
      if (o.scenario !== undefined && !SCENARIOS.includes(o.scenario)) errs.push({ path: `${O}/scenario`, code: 'invalid' });
      if (o.region_id !== undefined && !int(o.region_id, 1, 7)) errs.push({ path: `${O}/region_id`, code: 'invalid' });
      for (const k of ['min_working_days', 'max_working_days'] as const) if (!int(o[k], 0, 365)) errs.push({ path: `${O}/${k}`, code: 'out_of_range' });
      if (int(o.min_working_days, 0, 365) && int(o.max_working_days, 0, 365) && o.min_working_days > o.max_working_days) errs.push({ path: `${O}/max_working_days`, code: 'min_exceeds_max' });
      const key = `${o.scenario ?? ''}|${o.region_id ?? ''}`;
      if (keys.has(key)) errs.push({ path: `${O}/scenario`, code: 'duplicate_override' });
      keys.add(key);
    });
  });
  return errs;
}

/** Counts how many open tasks change when the draft is applied to them (rules that differ from the version in force). */
function slaPreview(x: SlaRuleSet, effective_date: string): SlaPublishPreview {
  const cur = C().slaSets.find((s) => s.is_active)!, SITES = ['TR204', 'MI129', 'WM105', 'ZW310', 'BG220', 'SB121'];
  const by = x.rules.map((r) => {
    const o = cur.rules.find((c) => c.task_code === r.task_code), open = OPEN_TASKS[r.task_code] ?? 0;
    const diff = JSON.stringify(canon(o ? [o] : [])) !== JSON.stringify(canon([r]));
    return { r, o, open, changed: diff ? open : 0 };
  });
  const samples: SlaPublishPreview['samples'] = [];
  by.forEach(({ r, o, changed }) => { for (let k = 0; k < changed && samples.length < 20; k++) { const delta = r.max_working_days - (o?.max_working_days ?? r.max_working_days); samples.push({ task_id: crypto.randomUUID(), site_code: SITES[(samples.length) % SITES.length], task_code: r.task_code, due_date_before: `2026-11-${String(2 + k).padStart(2, '0')}`, due_date_after: `2026-11-${String(Math.max(1, 2 + k + delta)).padStart(2, '0')}` }); } });
  const late = (f: (d: number) => boolean) => by.reduce((n, { r, o, changed }) => n + (o && f(r.max_working_days - o.max_working_days) ? Math.ceil(changed * 0.3) : 0), 0);
  return {
    set_id: x.id, effective_date, open_tasks_total: Object.values(OPEN_TASKS).reduce((a, b) => a + b, 0), changed_due_date_count: by.reduce((n, b) => n + b.changed, 0),
    became_late_count: late((d) => d < 0), no_longer_late_count: late((d) => d > 0), by_task: by.map(({ r, open, changed }) => ({ task_code: r.task_code, open_tasks: open, changed })), samples,
  };
}

type WeightInput = { reason: string; activities: { code: string; name_en: string; name_ar?: string | null; weight: number; items?: { code: string; name_en: string; name_ar?: string | null; weight: number; unit?: string | null; measure_rule?: string | null; source?: string | null }[] }[] } & Record<string, unknown>;
const w3 = (n: unknown) => typeof n === 'number' && n >= 0 && n <= 100 && Math.abs(Math.round(n * 1000) - n * 1000) < 1e-6;
const CODE = /^[A-Za-z0-9._-]{1,20}$/;
/** Closed-schema checks of a weight set body (not the 100% rule, which the preview and publish apply). */
function validateWeightInput(b: WeightInput) {
  const errs: { path: string; code: string }[] = [];
  for (const k of Object.keys(b)) if (!['reason', 'activities'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
  if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
  if (!Array.isArray(b.activities) || !b.activities.length || b.activities.length > 50) return [...errs, { path: '/activities', code: 'required' }];
  const AK = ['code', 'name_en', 'name_ar', 'weight', 'items'], IK = ['code', 'name_en', 'name_ar', 'weight', 'unit', 'measure_rule', 'source'], codes = new Set<string>();
  b.activities.forEach((a, i) => {
    const P = `/activities/${i}`;
    for (const k of Object.keys(a)) if (!AK.includes(k)) errs.push({ path: `${P}/${k}`, code: 'unknown_key' });
    if (!CODE.test(a.code ?? '')) errs.push({ path: `${P}/code`, code: 'invalid' }); else if (codes.has(a.code)) errs.push({ path: `${P}/code`, code: 'duplicate' });
    codes.add(a.code);
    if (!(a.name_en ?? '').trim()) errs.push({ path: `${P}/name_en`, code: 'required' });
    if (!w3(a.weight)) errs.push({ path: `${P}/weight`, code: 'out_of_range' });
    const ic = new Set<string>();
    (a.items ?? []).forEach((it, j) => {
      const Q = `${P}/items/${j}`;
      for (const k of Object.keys(it)) if (!IK.includes(k)) errs.push({ path: `${Q}/${k}`, code: 'unknown_key' });
      if (!CODE.test(it.code ?? '')) errs.push({ path: `${Q}/code`, code: 'invalid' }); else if (ic.has(it.code)) errs.push({ path: `${Q}/code`, code: 'duplicate' });
      ic.add(it.code);
      if (!(it.name_en ?? '').trim()) errs.push({ path: `${Q}/name_en`, code: 'required' });
      if (!w3(it.weight)) errs.push({ path: `${Q}/weight`, code: 'out_of_range' });
    });
  });
  return errs;
}
/** The 100% rule per level, with the paths of the contract. Reuses the screen's weightIssues. */
function weightErrors(set: Pick<WeightSet, 'activities'>) {
  return weightIssues(set).map((i) => ({ path: i.level === 'activities' ? '/activities' : `/activities/${set.activities.findIndex((a) => a.code === i.activity)}/items`, code: 'weights_must_total_100', message: `Total is ${i.sum}, not 100` }));
}
const DONE: Record<string, number> = { a1: 100, a2: 90, a3: 70, a4: 55, a5: 40, a6: 20, a7: 10, a8: 0 };
const contrib = (a?: { code: string; weight: number }) => (a ? Math.round(a.weight * (DONE[a.code] ?? 50)) / 100 : 0);
const progress = (s: Pick<WeightSet, 'activities'>) => Math.round(s.activities.reduce((n, a) => n + contrib(a), 0) * 10) / 10;

/** Q440: the confirmation state, with what stops a confirmation (the current and the next year need holidays, none tentative). A store saved before 0.14.2 starts from the seed. */
const CC = () => (C().calConfirm ??= initCfg().calConfirm);
const AL = () => (C().approvalLimits ??= initCfg().approvalLimits);
const MP = () => (C().mailPolicy ??= initCfg().mailPolicy);
const MK = () => (C().mailKinds ??= initCfg().mailKinds);
/** 0.15.1: nav.layout (a store saved before 0.15.1 starts from the seed). */
/** 0.15.190: the admin lock keys, kept in memory like the other small settings of the mock (both off by default). */
const locks: { block_public_sharing: boolean; disable_export: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { block_public_sharing: false, disable_export: false, version: 1, updated_at: null, updated_by: null };
/** 0.15.312: the operational limits (catalogue and defaults as ops_limits_catalogue() in migration 0402); a limit that was never saved reads as its default. */
const OPS_CATALOGUE: { key: string; group: string; unit: string; default: number; min: number; max: number }[] = [
  { key: 'users.return_claims_on_deactivation', group: 'sessions', unit: 'switch', default: 1, min: 0, max: 1 },
  { key: 'session.idle_hours', group: 'sessions', unit: 'hours', default: 8, min: 1, max: 24 },
  { key: 'session.absolute_hours', group: 'sessions', unit: 'hours', default: 12, min: 1, max: 72 },
  { key: 'stepup.seconds', group: 'sessions', unit: 'seconds', default: 300, min: 30, max: 3600 },
  { key: 'assignments.max_rows', group: 'rows', unit: 'rows', default: 2000, min: 100, max: 50000 },
  { key: 'import.max_rows', group: 'rows', unit: 'rows', default: 2000, min: 100, max: 50000 },
  { key: 'master_import.max_rows', group: 'rows', unit: 'rows', default: 5000, min: 100, max: 50000 },
  { key: 'register_import.max_rows', group: 'rows', unit: 'rows', default: 5000, min: 100, max: 50000 },
  { key: 'prefill.max_rows', group: 'rows', unit: 'rows', default: 5000, min: 100, max: 50000 },
  { key: 'prefill.max_sites', group: 'rows', unit: 'sites', default: 5000, min: 100, max: 50000 },
  { key: 'export.max_rows', group: 'exports', unit: 'rows', default: 100000, min: 1000, max: 1000000 },
  { key: 'idempotency.retention_hours', group: 'exports', unit: 'hours', default: 24, min: 1, max: 168 },
  { key: 'idempotency.max_entries', group: 'exports', unit: 'entries', default: 5000, min: 500, max: 100000 },
  { key: 'login.ip_attempts', group: 'sessions', unit: 'attempts', default: 10, min: 3, max: 100 },
  { key: 'login.ip_window_seconds', group: 'sessions', unit: 'seconds', default: 900, min: 60, max: 86400 },
  { key: 'login.ip_base_seconds', group: 'sessions', unit: 'seconds', default: 2, min: 1, max: 60 },
  { key: 'login.ip_max_seconds', group: 'sessions', unit: 'seconds', default: 60, min: 5, max: 3600 },
  { key: 'login.identifier_attempts', group: 'sessions', unit: 'attempts', default: 5, min: 3, max: 50 },
  { key: 'media.thumbnails_per_minute', group: 'media', unit: 'per_minute', default: 120, min: 0, max: 6000 },
  { key: 'rate.export_per_minute', group: 'rates', unit: 'per_minute', default: 10, min: 0, max: 600 },
  { key: 'rate.import_per_minute', group: 'rates', unit: 'per_minute', default: 10, min: 0, max: 600 },
  { key: 'rate.search_per_minute', group: 'rates', unit: 'per_minute', default: 60, min: 0, max: 6000 },
  { key: 'registers.custom_max', group: 'registers', unit: 'registers', default: 20, min: 1, max: 100 },
  { key: 'jobs.alert_lookback_hours', group: 'system', unit: 'hours', default: 24, min: 1, max: 168 },
];
const opsLimits: { stored: Record<string, number>; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { stored: {}, version: 1, updated_at: null, updated_by: null };
const opsView = () => ({
  items: OPS_CATALOGUE.map((c) => ({ ...c, value: opsLimits.stored[c.key] ?? c.default, is_default: !(c.key in opsLimits.stored) })),
  updated_at: opsLimits.updated_at, updated_by: opsLimits.updated_by, version: opsLimits.version, can_edit: isAdmin(),
});
/** 0.15.829: the training mode banner, in memory, off by default. */
const training: { on: boolean; text_en: string; text_ar: string; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { on: false, text_en: '', text_ar: '', version: 1, updated_at: null, updated_by: null };
const trainingView = () => ({ ...training, can_edit: isAdmin() });
/** 0.15.3822: the warehouse lots option, in memory, off by default. The warehouse mock reads it (`whLotsEnabled`). */
const whLots: { enabled: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } = { enabled: false, version: 1, updated_at: null, updated_by: null };
export const whLotsEnabled = () => whLots.enabled;
const whLotsView = () => ({ ...whLots, can_edit: isAdmin() });
const locksView = () => ({ ...locks, can_edit: isAdmin() });
const sblockView = () => ({ ...sblock, can_edit: isAdmin() });
/** 0.15.899 (N-092): the who-viewed log setting, in memory, everything off by default. */
const viewLog: { entity_types: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { entity_types: [], version: 1, updated_at: null, updated_by: null };
const viewLogView = () => ({ entity_types: viewLog.entity_types, allowed_types: ['staff', 'site', 'audit'], updated_at: viewLog.updated_at, updated_by: viewLog.updated_by, version: viewLog.version, can_edit: true });
/** 0.15.893 (N-050): the security pages role allowlist, in memory, empty by default. */
const secPages: { allowed: string[]; version: number; updated_at: string | null } = { allowed: [], version: 1, updated_at: null };
let secPagesBy: { id: string; display_name: string; employee_id: string | null } | null = null;
const secPagesView = () => ({
  roles: [
    { id: '11111111-1111-4111-8111-111111111111', code: 'PM', name_en: 'Project Manager', name_ar: 'مدير المشروع', allowed: secPages.allowed.includes('11111111-1111-4111-8111-111111111111') },
    { id: '22222222-2222-4222-8222-222222222222', code: 'MGMT', name_en: 'Management', name_ar: 'الإدارة', allowed: secPages.allowed.includes('22222222-2222-4222-8222-222222222222') },
  ],
  updated_at: secPages.updated_at, updated_by: secPagesBy, version: secPages.version, can_edit: isAdmin(),
});
/** 0.15.901 (migration 0901): the inbound-mail door (off by default) and its review drafts, in memory. */
interface EmailInDraftMock { id: string; received_at: string; message_id: string | null; from: string; to: string; subject: string; body: string; spf: string | null; dkim: string | null;
  status: 'pending' | 'converted' | 'discarded'; review: { at: string; by: { id: string; display_name: string; employee_id: string | null } | null; note: string; record_id: string | null } | null }
const emailIn: { enabled: boolean; token: string; allowlist: string[]; require_auth_results: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, token: '', allowlist: [], require_auth_results: true, version: 1, updated_at: null, updated_by: null };
const emailInView = () => ({ enabled: emailIn.enabled, has_token: emailIn.token !== '', allowlist: emailIn.allowlist, require_auth_results: emailIn.require_auth_results,
  updated_at: emailIn.updated_at, updated_by: emailIn.updated_by, version: emailIn.version, can_edit: isAdmin() });
const emailInDrafts: EmailInDraftMock[] = [
  { id: uid('e1'), received_at: '2026-11-28T09:15:00.000Z', message_id: '<m1@gw>', from: 'site.agent@example.com', to: 'inbound@workspace.example.com',
    subject: 'Pump station access blocked', body: 'The access road to the pump station is closed since Tuesday. The crew cannot reach the site.', spf: 'pass', dkim: 'pass', status: 'pending', review: null },
  { id: uid('e2'), received_at: '2026-11-27T14:02:00.000Z', message_id: '<m2@gw>', from: 'unknown@elsewhere.example', to: 'inbound@workspace.example.com',
    subject: 'Old note', body: 'An old note, already handled.', spf: 'pass', dkim: 'pass', status: 'discarded',
    review: { at: '2026-11-27T15:00:00.000Z', by: { id: uid('9999'), display_name: 'Admin', employee_id: '9999' }, note: 'Handled outside the workspace.', record_id: null } },
];
/** 0.15.193: the download lock categories (templates, uploaded files, generated documents), in memory, all off by default. */
const dlocks: { templates: boolean; uploaded_files: boolean; generated_documents: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { templates: false, uploaded_files: false, generated_documents: false, version: 1, updated_at: null, updated_by: null };
const dlocksView = () => ({ ...dlocks, can_edit: isAdmin() });

/** 0.15.191: support access (off by default) and the support grants, kept in memory like the lock keys. A grant is a time-limited delegation. */
const support: { enabled: boolean; max_hours: number; default_hours: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, max_hours: 72, default_hours: 24, version: 1, updated_at: null, updated_by: null };
type SupportGrant = { id: string; to: { id: string; display_name: string; employee_id: string | null }; from: { id: string; display_name: string; employee_id: string | null }; rights: string[]; valid_from: string; valid_to: string; revoked: boolean; revoked_at: string | null; reason: string };
const supportGrants: SupportGrant[] = [];
const SUPPORT_RIGHTS = ['templates.edit', 'fields.edit', 'documents.edit', 'warehouse.items.edit'];
/** 0.15.730: guest access (off by default) and the guests, kept in memory. A guest is a view-only account with an end date. */
const guestCfg: { enabled: boolean; max_days: number; default_days: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, max_days: 30, default_days: 7, version: 1, updated_at: null, updated_by: null };
type GuestRow = { user_id: string; display_name: string; email: string; note: string | null; expires_at: string; created_at: string; ended_at: string | null; end_reason: string | null; regions: number[]; modules: string[] };
const guestRows: GuestRow[] = [];
const GUEST_MODULES = ['sites', 'dashboard', 'reports', 'procurement', 'contractors', 'rf_design', 'acquisition', 'gecol', 'hlc', 'permits_hse', 'warehouse', 'quality', 'issues', 'risks', 'change_control', 'readiness', 'as_built', 'meetings'];
const guestView = () => ({ ...guestCfg, modules: GUEST_MODULES, can_edit: true });
const guestDto = (g: GuestRow) => ({ ...g, created_by: null, state: g.ended_at ? 'ended' : new Date(g.expires_at) <= new Date() ? 'expired' : 'active' });
const newDeviceView = () => ({ enabled: newDeviceState.enabled, code_minutes: newDeviceState.code_minutes, include_admins: newDeviceState.include_admins, mail_ready: true, updated_at: newDeviceState.updated_at, updated_by: newDeviceState.updated_by, version: newDeviceState.version, can_edit: true });
const passkeyView = () => ({ enabled: passkeyState.enabled, ready: passkeyState.ready, updated_at: passkeyState.updated_at, updated_by: passkeyState.updated_by, version: passkeyState.version, can_edit: true });
const supportView = () => ({ ...support, modules: ['templates', 'fields', 'lists', 'document_types', 'warehouse_items'], can_edit: true });
const supportDto = (g: SupportGrant) => ({
  id: g.id, from_user: g.from, to_user: g.to, target_kind: 'user', target: { kind: 'user', id: g.to.id, label: g.to.display_name }, scope: 'partial', rights: g.rights, region_codes: [], module_codes: [],
  allow_redelegate: false, valid_from: g.valid_from, valid_to: g.valid_to, state: g.revoked ? 'revoked' : new Date(g.valid_to) <= new Date() ? 'expired' : 'active', reason: g.reason, revoked_at: g.revoked_at,
});
const FIN_ROLES = [
  { code: 'PM', name_en: 'Project Manager', name_ar: 'مدير المشروع' },
  { code: 'FIN_OFFICER', name_en: 'Finance Officer', name_ar: 'مسؤول المالية' },
  { code: 'MANAGEMENT', name_en: 'Management', name_ar: 'الإدارة' },
];
const finReaders: { enabled: boolean; role_codes: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, role_codes: ['FIN_OFFICER', 'PM'], version: 1, updated_at: null, updated_by: null };
const financeReadersView = () => ({ ...finReaders, roles: FIN_ROLES, can_edit: isAdmin() });
// 0920: the product name (setting ui.product_name): the default until an admin edits it
const DEFAULT_PRODUCT_NAME = DEFAULT_DISPLAY_NAME;
const productName: { name: string; version: number } = { name: DEFAULT_PRODUCT_NAME, version: 1 };
const productNameView = () => ({ name: productName.name, is_default: productName.name === DEFAULT_PRODUCT_NAME, version: productName.version });
const identityView = () => ({ ...identity(), brands: [...BRANDS], can_edit: isAdmin() });
// 10860: Client Setup (client branding + trial period), off by default, in-memory like the product name above.
const clientBranding = { enabled: false, client_name: '', short_name: '', primary_color: '', accent_color: '', show_on_login: true, show_in_app: true, show_in_reports: true, show_in_emails: true, footer_text: '', support_email: '', website: '', version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
const clientTrial = { enabled: false, duration_days: 30, started_at: null as string | null, demo_data: 'none', demo_seeded_at: null as string | null, show_banner: true, banner_text: '', warn_days: 7, expiry_behaviour: 'notify_only', visible_to: 'all', version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
const trialDerived = () => {
  if (!clientTrial.enabled) return { status: 'disabled', ends_at: null, days_remaining: null };
  if (!clientTrial.started_at) return { status: 'not_started', ends_at: null, days_remaining: null };
  const ends = new Date(new Date(clientTrial.started_at).getTime() + clientTrial.duration_days * 86400000);
  const days = Math.ceil((ends.getTime() - Date.now()) / 86400000);
  if (days <= 0) return { status: 'expired', ends_at: ends.toISOString(), days_remaining: 0 };
  return { status: days <= clientTrial.warn_days ? 'expiring' : 'active', ends_at: ends.toISOString(), days_remaining: days };
};
const clientSetupView = () => ({
  branding: { ...clientBranding, logo: identity().logo ?? null },
  trial: { ...clientTrial, ...trialDerived() },
  can_edit: isAdmin(),
});

// 12230: standard system footer. The internal code identifier/year are derived, never stored in the mock state.
const FOOTER_KEYS = ['terms', 'privacy', 'security', 'support', 'documentation', 'status', 'cookies', 'do_not_share'] as const;
const footerLink = () => ({ visible: true, url: '', title_en: '', title_ar: '', body_en: '', body_ar: '' });
const systemFooter = {
  responsible_entity_en: '', responsible_entity_ar: '', contact_email: '', contact_url: '',
  jurisdiction_en: '', jurisdiction_ar: '', effective_date: '',
  show_on_login: true, show_in_settings: true, show_in_reports: true,
  links: Object.fromEntries(FOOTER_KEYS.map((k) => [k, footerLink()])) as Record<string, ReturnType<typeof footerLink>>,
  version: 1, updated_at: null as string | null,
  updated_by: null as { id: string; display_name: string; employee_id: string | null } | null,
};
const systemFooterView = (publicOnly = false) => ({
  identifier: SYSTEM_IDENTIFIER, year: new Date().getFullYear(), system_version: '0.15.12230',
  responsible_entity_en: systemFooter.responsible_entity_en, responsible_entity_ar: systemFooter.responsible_entity_ar,
  contact_email: systemFooter.contact_email, contact_url: systemFooter.contact_url,
  jurisdiction_en: systemFooter.jurisdiction_en, jurisdiction_ar: systemFooter.jurisdiction_ar, effective_date: systemFooter.effective_date,
  show_on_login: systemFooter.show_on_login, show_in_settings: systemFooter.show_in_settings, show_in_reports: systemFooter.show_in_reports,
  links: Object.fromEntries(FOOTER_KEYS.filter((k) => !publicOnly || systemFooter.links[k]!.visible).map((k) => [k, { ...systemFooter.links[k] }])),
  ...(publicOnly ? {} : { updated_at: systemFooter.updated_at, updated_by: systemFooter.updated_by, can_edit: isAdmin() }),
  version: systemFooter.version,
});

/** 0.15.97: the login page settings with the system version (shown to signed-in users only). */
const CARD_FIELDS = CARD_KEYS;
const loginPageView = () => ({ ...loginPage(), bg_slots: loginBgSlots(), server_version: '0.15.12230', can_edit: isAdmin() });
const NL = () => (C().navLayout ??= initCfg().navLayout);
const navView = () => {
  const c = NL();
  return { layout: c.layout ?? null, is_default: c.layout == null, catalogue: NAV_SIDE.map((n) => n.key), updated_at: c.updated_at, updated_by: c.updated_by ? ref(c.updated_by) : null, version: c.version, can_edit: isAdmin() };
};
/** The rules of admin_set_nav_layout (migration 0081): the clean layout or the field errors. Exported for unit tests. */
export function cleanNavLayout(raw: unknown): { layout: unknown; errors: { path: string; code: string }[] } {
  const errs: { path: string; code: string }[] = [];
  const known = new Set(NAV_SIDE.map((n) => n.key));
  const keys = new Set<string>(); const ids = new Set<string>();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { layout: null, errors: [{ path: '/layout', code: 'invalid' }] };
  for (const k of Object.keys(raw)) if (k !== 'headings') errs.push({ path: `/layout/${k}`, code: 'unknown_field' });
  const hs = (raw as { headings?: unknown }).headings;
  if (!Array.isArray(hs)) return { layout: null, errors: [...errs, { path: '/layout/headings', code: 'required' }] };
  if (hs.length < 1 || hs.length > 30) return { layout: null, errors: [...errs, { path: '/layout/headings', code: 'too_many' }] };
  let n = 0;
  const head = (h: unknown, p: string, depth: 1 | 2): unknown => {
    n++;
    if (!h || typeof h !== 'object' || Array.isArray(h)) { errs.push({ path: p, code: 'invalid' }); return null; }
    const o = h as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!['id', 'name_en', 'name_ar', 'icon', 'children'].includes(k)) errs.push({ path: `${p}/${k}`, code: 'unknown_field' });
    if (typeof o.id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(o.id)) errs.push({ path: `${p}/id`, code: 'invalid' });
    else if (ids.has(o.id)) errs.push({ path: `${p}/id`, code: 'duplicate_id' }); else ids.add(o.id);
    for (const f of ['name_en', 'name_ar']) {
      const v = typeof o[f] === 'string' ? (o[f] as string).trim() : '';
      if (!v) errs.push({ path: `${p}/${f}`, code: 'required' }); else if (v.length > 60) errs.push({ path: `${p}/${f}`, code: 'too_long' });
    }
    if (o.icon != null && (typeof o.icon !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(o.icon))) errs.push({ path: `${p}/icon`, code: 'invalid' });
    if (!Array.isArray(o.children)) { errs.push({ path: `${p}/children`, code: 'required' }); return null; }
    if (o.children.length > 200) errs.push({ path: `${p}/children`, code: 'too_many' });
    const kids = o.children.map((c: unknown, i: number) => {
      const cp = `${p}/children/${i}`;
      if (typeof c === 'string') {
        if (!known.has(c)) errs.push({ path: cp, code: 'unknown_item' }); else if (keys.has(c)) errs.push({ path: cp, code: 'duplicate_item' }); else keys.add(c);
        return c;
      }
      if (c && typeof c === 'object' && !Array.isArray(c)) { if (depth === 2) { errs.push({ path: cp, code: 'too_deep' }); return null; } return head(c, cp, 2); }
      errs.push({ path: cp, code: 'invalid' }); return null;
    });
    return { id: o.id, name_en: String(o.name_en ?? '').trim(), name_ar: String(o.name_ar ?? '').trim(), icon: typeof o.icon === 'string' ? o.icon : null, children: kids };
  };
  const out = hs.map((h, i) => head(h, `/layout/headings/${i}`, 1));
  if (n > 100) errs.push({ path: '/layout/headings', code: 'too_many' });
  return errs.length ? { layout: null, errors: errs } : { layout: { headings: out }, errors: [] };
}
/** 0.14.6: imports.async_rows (a store saved before 0.14.6 starts from the seed). */
const IM = () => (C().imports ??= initCfg().imports);
const TN = { enabled: true, days: 14, version: 1, updated_at: null as string | null };
const tplNoticeView = () => ({ enabled: TN.enabled, days: TN.days, default_days: 14, min: 1, max: 365, updated_at: TN.updated_at, updated_by: null, version: TN.version, can_edit: viewer()?.key === 'admin' || !!viewer()?.nav.includes('settings') });
const importsView = () => {
  const c = IM();
  return { async_rows: c.async_rows, default_async_rows: 50, min: 10, max: 500, updated_at: c.updated_at, updated_by: c.updated_by ? ref(c.updated_by) : null, version: c.version, can_edit: isAdmin() };
};
/** D49 part 3 (0.15.322): imports.upload_policy. */
const MERGE = { templates_owner: false, version: 1, updated_at: null as string | null };
const mergeView = () => ({ templates_owner: MERGE.templates_owner, default: false, updated_at: MERGE.updated_at, updated_by: null, version: MERGE.version, can_edit: isAdmin(), can_merge: isAdmin() });
const MATCH = { auto: 90, review: 60, gap: 10, version: 1, updated_at: null as string | null };
// 10910: Excel security settings (defaults mirror imports/excel-security.ts)
const EXCEL_SEC = {
  enabled: true, require_signed_template: false, allow_legacy_unsigned: true,
  accept_compatible_versions: true, compatible_version_lag: 5,
  max_file_bytes: 5242880, max_uncompressed_bytes: 41943040, max_entries: 500, max_sheets: 128,
  max_rows_per_sheet: 100000, max_columns_per_sheet: 512, max_cell_chars: 32767, max_cells_total: 2000000,
  worker_enabled: true, worker_timeout_ms: 15000, worker_cpu_ms: 10000, worker_memory_mb: 256, worker_rss_mb: 512, worker_max_concurrent: 2, worker_queue_max: 32, worker_queue_timeout_ms: 15000,
  virus_scan_required: true, scan_failure: 'fail_closed' as 'fail_closed' | 'fail_open',
  rate_limit_per_minute: 10, download_rate_limit_per_minute: 10, retention_days: 30, audit_rejections: true, audit_acceptances: true,
  version: 1, updated_at: null as string | null,
};
const excelSecView = () => ({ ...EXCEL_SEC, updated_by: null, can_edit: isAdmin() });
const matchView = () => ({ auto: MATCH.auto, review: MATCH.review, gap: MATCH.gap, defaults: { auto: 90, review: 60, gap: 10 }, updated_at: MATCH.updated_at, updated_by: null, version: MATCH.version, can_edit: isAdmin() });
const policyView = () => {
  const c = IM();
  return { policy: c.upload_policy ?? 'enforce', default_policy: 'enforce', policies: ['enforce', 'accept_incomplete'], updated_at: c.policy_updated_at ?? null,
    updated_by: c.policy_updated_by ? ref(c.policy_updated_by) : null, version: c.policy_version ?? 1, can_edit: isAdmin() };
};
const confirmation = () => {
  const c = CC(), h = C().holidays, y = Number(TODAY.slice(0, 4));
  const blockers = [y, y + 1].flatMap((yr): { code: 'no_holidays' | 'tentative_remaining'; year: number; count: number }[] => {
    const rows = h.filter((x) => x.date.startsWith(String(yr)));
    return !rows.length ? [{ code: 'no_holidays', year: yr, count: 0 }] : rows.some((x) => x.tentative) ? [{ code: 'tentative_remaining', year: yr, count: rows.filter((x) => x.tentative).length }] : [];
  });
  return { confirmed: c.confirmed, confirmed_at: c.confirmed ? c.at : null, confirmed_by: c.confirmed && c.by ? ref(c.by) : null, version: c.version, can_edit: isAdmin(), blockers };
};
const summary = () => {
  const h = C().holidays, tent = h.filter((x) => x.tentative && x.date >= TODAY).sort((a, b) => a.date.localeCompare(b.date));
  return { tentative_count: h.filter((x) => x.tentative).length, next_tentative_date: tent[0]?.date ?? null, tentative_reminder_due: !!tent[0] && day(tent[0].date) - day(TODAY) <= 14 * 864e5, next_year: 2027, next_year_table_empty: !h.some((x) => x.date.startsWith('2027')),
    // contract 0.12.0 (Q4, D4b): the official calendar is pending owner data; tentative dates count now
    official_calendar_pending: !CC().confirmed, tentative_counted: true,
    official_confirmed_at: CC().confirmed ? CC().at : null, official_confirmed_by: CC().confirmed && CC().by ? ref(CC().by!) : null };
};
const changed = (holiday: Holiday) => HttpResponse.json({ holiday, affected_open_tasks: 12, recalculation_job_id: null });

const POLICY_KEYS = ['reason', 'enabled', 'timezone', 'digest_hour', 'work_days_follow_calendar', 'work_days', 'thresholds', 'columns', 'matrix'];
const TH: Record<string, [number, number]> = { approval_remind_hours: [4, 168], approval_escalate_days: [1, 30], sla_warning_days_before_max: [0, 30], rate_cap_per_hour: [5, 500], retention_days: [30, 730] };

/** Pure validation of a notification policy body (also unit-tested). */
export function validatePolicy(b: NotificationPolicyInput & Record<string, unknown>, tzOk = (z: string) => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return true; } catch { return false; } }) {
  const errs: { path: string; code: string }[] = [];
  for (const k of Object.keys(b)) if (!POLICY_KEYS.includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
  if (!tzOk(b.timezone ?? '')) errs.push({ path: '/timezone', code: 'invalid_timezone' });
  if (!int(b.digest_hour, 0, 23)) errs.push({ path: '/digest_hour', code: 'out_of_range' });
  const t = (b.thresholds ?? {}) as Record<string, number>;
  for (const k of Object.keys(t)) if (!TH[k]) errs.push({ path: `/thresholds/${k}`, code: 'unknown_key' });
  for (const [k, [lo, hi]] of Object.entries(TH)) if (!int(t[k], lo, hi)) errs.push({ path: `/thresholds/${k}`, code: t[k] === undefined ? 'required' : 'out_of_range' });
  if (!errs.some((e) => e.path.startsWith('/thresholds/approval_')) && t.approval_escalate_days * 24 <= t.approval_remind_hours)
    errs.push({ path: '/thresholds/approval_escalate_days', code: 'must_exceed_remind_hours' }, { path: '/thresholds/approval_remind_hours', code: 'must_exceed_remind_hours' });
  if (!b.work_days_follow_calendar && !(b.work_days ?? []).length) errs.push({ path: '/work_days', code: 'required' });
  (b.matrix ?? []).forEach((row, i) => {
    const def = CATALOGUE.find((c) => c.code === row.type_code);
    if (!def) return void errs.push({ path: `/matrix/${i}/type_code`, code: 'unknown_type' });
    if (def.mandatory) {
      (['in_app', 'email'] as const).forEach((ch) => { if (def.default_channels[ch] && !row.channels[ch]) errs.push({ path: `/matrix/${i}/channels/${ch}`, code: 'mandatory_locked' }); });
      row.cells.forEach((c, j) => { if (!c.on) errs.push({ path: `/matrix/${i}/cells/${j}`, code: 'mandatory_locked' }); });
    }
  });
  return errs;
}

/** F20 (contract 0.15.24): the dashboard settings in memory. The catalogue mirrors migration 0108; the values are the seed. */
const DASH_CATALOGUE = {
  kpis: [
    { code: 'sla_breach', label_en: 'SLA breaches (open tasks past the maximum)', label_ar: 'تجاوزات SLA', unit: 'pct', direction: 'lower', default_green: 5, default_amber: 10 },
    { code: 'sla_at_risk', label_en: 'SLA at risk (past the warning share)', label_ar: 'SLA معرّض للخطر', unit: 'pct', direction: 'lower', default_green: 10, default_amber: 20 },
    { code: 'data_quality_gap', label_en: 'Empty mandatory cells', label_ar: 'خلايا إلزامية فارغة', unit: 'pct', direction: 'lower', default_green: 2, default_amber: 5 },
    { code: 'vehicle_ready', label_en: 'Vehicle-ready rate of assignments', label_ar: 'نسبة جاهزية المركبة', unit: 'pct', direction: 'higher', default_green: 90, default_amber: 75 },
    { code: 'advances_open_after_close', label_en: 'Advances open after the work closed', label_ar: 'سلفيات مفتوحة بعد إغلاق العمل', unit: 'count', direction: 'lower', default_green: 0, default_amber: 3 },
    { code: 'dismantle_pending', label_en: 'Dismantle CW and TE pending', label_ar: 'تفكيك CW وTE المعلّق', unit: 'count', direction: 'lower', default_green: 0, default_amber: 5 },
    { code: 'as_built_submitted', label_en: 'As-Built submitted against PAC', label_ar: 'As-Built المقدَّم مقابل PAC', unit: 'pct', direction: 'higher', default_green: 90, default_amber: 70 },
    { code: 'time_in_state_p85', label_en: 'Time in state, 85th percentile', label_ar: 'الزمن في الحالة، المئين 85', unit: 'days', direction: 'lower', default_green: 10, default_amber: 20 },
    { code: 'stale_tasks', label_en: 'Stale tasks (idle for N working days)', label_ar: 'مهام راكدة', unit: 'pct', direction: 'lower', default_green: 5, default_amber: 10 },
    { code: 'on_air_vs_target', label_en: 'On-Air against the monthly target', label_ar: 'الربط On-Air مقابل الهدف', unit: 'pct', direction: 'higher', default_green: 100, default_amber: 80 },
  ],
  cards: [
    { code: 'site_map', label_en: 'Site map', label_ar: 'خريطة المواقع' },
    { code: 'f13', label_en: 'Risk matrix, data quality, decisions, swap and relocation', label_ar: 'مصفوفة المخاطر وجودة البيانات والقرارات والاستبدال والنقل' },
    { code: 'headline', label_en: 'Headline KPIs', label_ar: 'المؤشرات الرئيسية' },
    { code: 'pipeline', label_en: 'Milestone pipeline', label_ar: 'مسار المعالم' },
    { code: 'health_ps', label_en: 'Health index and Project Status', label_ar: 'مؤشر الصحة وحالة المشروع' },
    { code: 'streams', label_en: 'Streams', label_ar: 'المسارات' },
    { code: 'sla', label_en: 'SLA per stage and top late tasks', label_ar: 'SLA لكل مرحلة' },
    { code: 'gates_issues_delay', label_en: 'Blocked gates, issues and delay attribution', label_ar: 'البوابات المعطلة والقضايا والتأخير' },
    { code: 'goals', label_en: 'Goals', label_ar: 'الأهداف' },
    { code: 'regions', label_en: 'Regions', label_ar: 'المناطق' },
    { code: 'ps_detail', label_en: 'Project Status detail: activities A1..A8 with their items', label_ar: 'تفصيل حالة المشروع: الأنشطة A1..A8 وبنودها' },
    { code: 'region_health', label_en: 'Region health', label_ar: 'صحة المناطق' },
    { code: 'ops_procurement', label_en: 'Procurement and materials', label_ar: 'المشتريات والمواد' },
    { code: 'pinned_views', label_en: 'Pinned views', label_ar: 'العروض المثبتة' },
    { code: 'pinned_cards', label_en: 'Pinned cards', label_ar: 'البطاقات المثبتة' },
    { code: 'warehouse_stock', label_en: 'Warehouse stock: received, issued, returned, on hand and available per item group', label_ar: 'مخزون المستودع: المستلم والمصروف والمرتجع والمتوفر لكل مجموعة أصناف' },
    { code: 'site_health', label_en: 'Site health: one colour per site', label_ar: 'صحة المواقع: لون لكل موقع' },
    { code: 'ops_scurve', label_en: 'Progress curve: planned vs actual, velocity and forecast', label_ar: 'منحنى التقدم: المخطط مقابل الفعلي والسرعة والتوقع' },
    { code: 'ehs_ptw', label_en: 'EHS / Permit to Work: active permits, stop-work, expiring certificates and PPE inspection due', label_ar: 'السلامة وتصاريح العمل: التصاريح السارية وإيقاف العمل والشهادات المنتهية وفحص مهمات الوقاية' },
    { code: 'ops_permits_hse', label_en: 'Permits and HSE: status, validity, stop-work and PTW checks', label_ar: 'التصاريح والسلامة: الحالة والصلاحية وإيقاف العمل وفحوصات تصاريح العمل' },
    { code: 'ops_gecol_hlc', label_en: 'Power and fiber readiness: GECOL and HLC waiting sites by age', label_ar: 'جاهزية الكهرباء والألياف: مواقع GECOL وHLC المنتظرة حسب العمر' },
    { code: 'ops_contractors', label_en: 'Contractor and supplier scorecard: levels, delay and quality', label_ar: 'بطاقة أداء المقاولين والموردين: المستويات والتأخير والجودة' },
    { code: 'ops_quality', label_en: 'Quality: open snags and NCR, closure age, first-time acceptance', label_ar: 'الجودة: الـSnag والـNCR المفتوحة وعمر الإغلاق والقبول من أول مرة' },
    { code: 'ops_approvals', label_en: 'Pending approvals: waiting review or approval, ages per role', label_ar: 'الموافقات المعلقة: بانتظار المراجعة أو الاعتماد، الأعمار حسب الدور' },
    { code: 'activity_calendar', label_en: 'Activity heat calendar: deliveries, approvals and issues per day', label_ar: 'تقويم النشاط الحراري: التسليمات والموافقات والقضايا يوميًا' },
    { code: 'hub_cards', label_en: 'Hub tiles: open work, stock, quality, safety, test pass rate, contractors, finance', label_ar: 'بطاقات المراكز: العمل المفتوح والمخزون والجودة والسلامة ونسبة نجاح الاختبار والمقاولون والمالية' },
    { code: 'attendance', label_en: 'Attendance today: punches, on-site rate, open and waiting for a decision', label_ar: 'الحضور اليوم: التسجيلات ونسبة الحضور في الموقع والمفتوح وبانتظار القرار' },
    { code: 'kpi_disciplines', label_en: 'KPI tiles per discipline: design, procurement, civil, TE, handover, power and fiber', label_ar: 'مؤشرات لكل تخصص: التصميم والمشتريات والمدني والتركيبات والتسليم والكهرباء والألياف' },
    { code: 'ops_phase', label_en: 'Phase scope: sites per project phase, progress and derived targets', label_ar: 'نطاق المراحل: المواقع لكل مرحلة والتقدم والمستهدفات المشتقة' },
    { code: 'ops_invoices', label_en: 'Invoices: ages, due dates and overdue', label_ar: 'الفواتير: الأعمار وتواريخ الاستحقاق والمتأخر' },
    { code: 'ops_warehouse', label_en: 'Warehouse: movements waiting for entry, review or approval', label_ar: 'المخازن: الحركات بانتظار الإدخال أو المراجعة أو الاعتماد' },
    { code: 'ops_stale', label_en: 'Stale open risks and issues', label_ar: 'المخاطر والمشكلات المفتوحة الراكدة' },
    { code: 'ops_changes', label_en: 'Change requests and overdue meeting actions', label_ar: 'طلبات التغيير وبنود الاجتماعات المتأخرة' },
    { code: 'ops_finance', label_en: 'Restricted financial summary: advances and disbursed against completion', label_ar: 'ملخص مالي مقيّد: السلف والمنصرف مقابل الإنجاز' },
    { code: 'ops_compare', label_en: 'Comparison: regions and contractors side by side', label_ar: 'مقارنة المناطق والمقاولين جنباً إلى جنب' },
  ],
};
const dashSeedThresholds = Object.fromEntries(DASH_CATALOGUE.kpis.map((k) => [k.code, { green: k.default_green, amber: k.default_amber }]));
let dashState = {
  version: 0,
  targets: { sites_per_batch: null as number | null, monthly_on_air: null as number | null },
  thresholds: dashSeedThresholds as Record<string, { green: number; amber: number }>,
  tabs: { pmo: { order: [] as string[], hidden: [] as string[] }, cw: { order: [] as string[], hidden: [] as string[] }, te: { order: [] as string[], hidden: [] as string[] } },
  updated_at: null as string | null,
  updated_by: null as null | { id: string; display_name: string; employee_id: string | null },
};
/** Custom metric widgets (contract 0.15.594): the setting dashboard.custom_widgets, version 0 until the first save. Each one is also a card of the catalogue. */
type CwItem = { code: string; name_en: string; name_ar?: string; register_key: string; filter?: unknown; measure: string; date_from?: string | null; date_to?: string | null; chart?: string };
let cwState = { version: 0, items: [] as CwItem[], updated_at: null as string | null, updated_by: null as null };
export const customWidgetItems = (): CwItem[] => cwState.items;
const dashView = () => ({
  ...dashState,
  catalogue: { ...DASH_CATALOGUE, cards: [...cwState.items.map((w) => ({ code: w.code, label_en: w.name_en, label_ar: w.name_ar || w.name_en })), ...DASH_CATALOGUE.cards] },
});
/** The weekday of the weekly dashboard snapshot (contract 0.15.430): the setting dashboard.snapshot_weekday, default 4 (Thursday), version 0 until the first save. */
let fileSources: { source: string; name_en: string; name_ar: string | null; owner_kind: string; module_key: string; is_active: boolean; sort_order: number; version: number }[] = [
  { source: 'document_file', name_en: 'Document file', name_ar: 'ملف مستند', owner_kind: 'document', module_key: 'sites', is_active: true, sort_order: 10, version: 1 },
  { source: 'snag_photo', name_en: 'Snag photo', name_ar: 'صورة ملاحظة', owner_kind: 'snag', module_key: 'quality', is_active: true, sort_order: 20, version: 1 },
  { source: 'company_document', name_en: 'Company document', name_ar: 'مستند شركة', owner_kind: 'company', module_key: 'contractors', is_active: true, sort_order: 30, version: 1 },
];
let linkTypes: { code: string; name_en: string; name_ar: string | null; from_kind: string; to_kind: string; source: string; is_active: boolean; sort_order: number; version: number; link_count: number }[] = [
  { code: 'register_field', name_en: 'Register link field', name_ar: 'حقل ربط سجل', from_kind: 'register_record', to_kind: 'register_record', source: 'register_field', is_active: true, sort_order: 10, version: 1, link_count: 12 },
];
let entityKinds: { kind: string; name_en: string; name_ar: string | null; module_key: string; has_related: boolean; is_active: boolean; sort_order: number; version: number; href_template: string }[] = [
  { kind: 'site', name_en: 'Site', name_ar: 'موقع', module_key: 'sites', has_related: true, is_active: true, sort_order: 10, version: 1, href_template: '/sites/{id}' },
  { kind: 'company', name_en: 'Company', name_ar: 'شركة', module_key: 'contractors', has_related: true, is_active: true, sort_order: 20, version: 1, href_template: '/companies/{id}' },
  { kind: 'task', name_en: 'Task', name_ar: 'مهمة', module_key: 'sites', has_related: true, is_active: true, sort_order: 30, version: 1, href_template: '/sites/{site_id}?task={id}' },
  { kind: 'register_record', name_en: 'Register record', name_ar: 'سجل في سجل', module_key: 'registers', has_related: false, is_active: true, sort_order: 70, version: 1, href_template: '/registers/{register_key}?record={id}' },
];
let snapState = { version: 0, weekday: 4, updated_at: null as string | null, updated_by: null as null };
const snapView = () => ({ ...snapState });
let tabState = { version: 0, cw: ['A2', 'A4'], te: ['A5', 'A6', 'A7'], updated_at: null as string | null, updated_by: null as null };
const tabView = () => ({ ...tabState });
/** The site-complexity weighting switch (contract 0.15.4682): on until saved off. */
let cxState = { version: 0, enabled: true, min_coefficient: 0.25, max_coefficient: 4, updated_at: null as string | null, updated_by: null as null };
const cxView = () => ({ ...cxState });
/** The colours of the progress figures (contract 0.15.432): nothing enabled until saved, the suggested numbers shown. */
const RAG_CAT = [
  { code: 'spi', label_en: 'Progress vs plan index (SPI)', label_ar: 'مؤشر التقدم مقابل الخطة (SPI)', unit: 'index', min: 0, max: 5, default_green: 0.95, default_amber: 0.85 },
  { code: 'progress_gap', label_en: 'Progress against plan (points)', label_ar: 'التقدم مقابل الخطة (نقاط)', unit: 'points', min: -100, max: 100, default_green: -2, default_amber: -5 },
  { code: 'velocity', label_en: 'Weekly velocity (points per week)', label_ar: 'السرعة الأسبوعية (نقاط في الأسبوع)', unit: 'points_per_week', min: -100, max: 100, default_green: 1.5, default_amber: 0.75 },
];
let ragState: { version: number; saved: Record<string, { enabled: boolean; green: number; amber: number }>; updated_at: string | null } = { version: 0, saved: {}, updated_at: null };
// Multi Project (0.15.7226): the switch set, the directory and the own default project. Off by default.
let multiProject = { enabled: false, picker_after_login: false, switcher_visible: false, default_project_code: 'program', allow_cross_project_links: false, portfolio_readonly: false, isolation: false, version: 0, updated_at: null as string | null };
const mpProjects = [
  { id: '00000000-0000-0000-0000-0000000000aa', code: 'program', name_en: 'Program', name_ar: 'البرنامج', is_active: true, is_member: true, is_default: true, site_count: 12 },
  { id: '00000000-0000-0000-0000-0000000000ab', code: 'north', name_en: 'North', name_ar: 'الشمال', is_active: true, is_member: true, is_default: false, site_count: 4 },
];
const mpView = () => ({ ...multiProject, updated_by: null });
const mpDirectory = () => ({
  settings: { ...multiProject },
  current_project_code: multiProject.default_project_code,
  projects: mpProjects.map((p) => ({ ...p, is_default: p.code === multiProject.default_project_code })),
});
// N-133 (0.15.2003): the portfolio rollup switch and its figures.
let portfolioState: { enabled: boolean; version: number; updated_at: string | null; updated_by: null } = { enabled: false, version: 0, updated_at: null, updated_by: null };
const ragView = () => ({
  items: RAG_CAT.map((c) => ({ ...c, enabled: ragState.saved[c.code]?.enabled ?? false, green: ragState.saved[c.code]?.green ?? c.default_green, amber: ragState.saved[c.code]?.amber ?? c.default_amber })),
  version: ragState.version, updated_at: ragState.updated_at, updated_by: null,
});
/** ENG-19 (contract 0.15.4918): the one thresholds store. The catalogue mirrors migration 4918 (the kpi contexts derive from the F20 catalogue). */
const RAG2_CAT = [
  ...DASH_CATALOGUE.kpis.map((k) => ({ code: `kpi_${k.code}`, grp: 'kpi', label_en: k.label_en, label_ar: k.label_ar, unit: k.unit, min: 0, max: 100000, direction: k.direction, default_green: k.default_green, default_amber: k.default_amber })),
  { code: 'progress_spi', grp: 'progress', label_en: 'Progress vs plan index (SPI)', label_ar: 'مؤشر التقدم مقابل الخطة (SPI)', unit: 'index', min: 0, max: 5, direction: 'higher', default_green: 0.95, default_amber: 0.85 },
  { code: 'progress_gap', grp: 'progress', label_en: 'Progress against plan (points)', label_ar: 'التقدم مقابل الخطة (نقاط)', unit: 'points', min: -100, max: 100, direction: 'higher', default_green: -2, default_amber: -5 },
  { code: 'progress_velocity', grp: 'progress', label_en: 'Weekly velocity (points per week)', label_ar: 'السرعة الأسبوعية (نقاط في الأسبوع)', unit: 'points_per_week', min: -100, max: 100, direction: 'higher', default_green: 1.5, default_amber: 0.75 },
  { code: 'contractor_snag_overdue_pct', grp: 'contractors', label_en: 'Contractors: overdue snags', label_ar: 'المقاولون: الملاحظات المتأخرة', unit: 'pct', min: 0, max: 100, direction: 'lower', default_green: 10, default_amber: 25 },
  { code: 'contractor_snag_return_pct', grp: 'contractors', label_en: 'Contractors: returned snags', label_ar: 'المقاولون: الملاحظات المعادة', unit: 'pct', min: 0, max: 100, direction: 'lower', default_green: 20, default_amber: 40 },
  { code: 'contractor_quality_fail_pct', grp: 'contractors', label_en: 'Contractors: failed quality inspections', label_ar: 'المقاولون: فحوص الجودة الراسبة', unit: 'pct', min: 0, max: 100, direction: 'lower', default_green: 10, default_amber: 20 },
  { code: 'contractor_contract_expiry_days', grp: 'contractors', label_en: 'Contractors: days left to the contract end', label_ar: 'المقاولون: الأيام المتبقية لنهاية العقد', unit: 'days', min: 0, max: 365, direction: 'higher', default_green: 60, default_amber: 15 },
  { code: 'risk_matrix', grp: 'risk', label_en: 'Risk matrix bands (low and medium edges)', label_ar: 'نطاقات مصفوفة المخاطر (حدا المنخفض والمتوسط)', unit: 'score', min: 1, max: 16, direction: 'lower', default_green: 4, default_amber: 9 },
  { code: 'site_tasks_late_pct', grp: 'site', label_en: 'Site health: late tasks', label_ar: 'صحة الموقع: المهام المتأخرة', unit: 'pct', min: 0, max: 100, direction: 'lower', default_green: 5, default_amber: 10 },
  { code: 'site_open_snags', grp: 'site', label_en: 'Site health: open snags', label_ar: 'صحة الموقع: الملاحظات المفتوحة', unit: 'count', min: 0, max: 100000, direction: 'lower', default_green: 0, default_amber: 3 },
  { code: 'site_docs_missing_pct', grp: 'site', label_en: 'Site health: missing required documents', label_ar: 'صحة الموقع: المستندات المطلوبة الناقصة', unit: 'pct', min: 0, max: 100, direction: 'lower', default_green: 2, default_amber: 5 },
  { code: 'site_sla_breach_pct', grp: 'site', label_en: 'Site health: SLA breaches of open tasks', label_ar: 'صحة الموقع: تجاوزات SLA للمهام المفتوحة', unit: 'pct', min: 0, max: 100, direction: 'lower', default_green: 5, default_amber: 10 },
  { code: 'delay_risk', grp: 'site', label_en: 'Site delay risk score', label_ar: 'درجة خطر التأخير في الموقع', unit: 'score', min: 1, max: 100, direction: 'lower', default_green: 29, default_amber: 59 },
  { code: 'milestone_late_days', grp: 'milestone', label_en: 'Milestone: days past the planned date', label_ar: 'المعلم: الأيام بعد التاريخ المخطط', unit: 'days', min: 0, max: 3650, direction: 'lower', default_green: 0, default_amber: 7 },
  { code: 'warehouse_receive_rate', grp: 'warehouse', label_en: 'Warehouse: receipts naming a Procurement order', label_ar: 'المستودع: سندات الاستلام المرتبطة بأمر مشتريات', unit: 'pct', min: 0, max: 100, direction: 'higher', default_green: 90, default_amber: 75 },
  { code: 'warehouse_stock_shortage_pct', grp: 'warehouse', label_en: 'Warehouse: items under the reorder point', label_ar: 'المستودع: الأصناف تحت نقطة إعادة الطلب', unit: 'pct', min: 0, max: 100, direction: 'lower', default_green: 2, default_amber: 5 },
  { code: 'health_score', grp: 'site', label_en: 'Health score bands', label_ar: 'نطاقات درجة الصحة', unit: 'score', min: 0, max: 100, direction: 'higher', default_green: 85, default_amber: 70 },
  { code: 'contractor_ranking', grp: 'contractors', label_en: 'Contractor ranking bands', label_ar: 'نطاقات ترتيب المقاولين', unit: 'score', min: 0, max: 100, direction: 'higher', default_green: 80, default_amber: 60 },
];
let rag2State: { version: number; saved: Record<string, { enabled: boolean; green: number; amber: number }>; updated_at: string | null } = { version: 0, saved: {}, updated_at: null };
const rag2View = () => ({
  items: RAG2_CAT.map((c) => ({ ...c, enabled: rag2State.saved[c.code]?.enabled ?? false, green: rag2State.saved[c.code]?.green ?? c.default_green, amber: rag2State.saved[c.code]?.amber ?? c.default_amber })),
  version: rag2State.version, updated_at: rag2State.updated_at, updated_by: null,
});
/** The number of weeks the dashboard forecast averages (contract 0.15.431): the setting dashboard.forecast_window_weeks, default 4, version 0 until the first save. */
let fcState = { version: 0, weeks: 4, updated_at: null as string | null, updated_by: null as null };
const fcView = () => ({ ...fcState });
/** The default warranty months by contractor and scope (contract 0.15.1366, GR-4): the setting warranty.default_months, empty until the first save. */
type WdmRow = { contractor: string | null; scope: string | null; months: number };
let wdmState = { version: 0, rows: [] as WdmRow[], updated_at: null as string | null, updated_by: null as null };
/** The weather overlay (contract 0.15.2770, N-136): the setting weather.config, OFF until an admin saves it. */
type WxCfg = { enabled: boolean; provider: 'open_meteo' | 'met_no'; days: number; refresh_minutes: number; rain_mm: number; wind_kmh: number; heat_c: number };
let wxState: WxCfg & { version: number; updated_at: string | null; updated_by: null } = { enabled: false, provider: 'open_meteo', days: 3, refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42, version: 0, updated_at: null, updated_by: null };
/** A forecast for the mock sites: every seventh site has a rainy and windy second day, every eleventh a hot first day, the rest is fair. */
const wxDays = (i: number) => Array.from({ length: wxState.days }, (_, k) => {
  const d = new Date(`${tripoliToday()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + k);
  const rainy = i % 7 === 0 && k === 1, hot = i % 11 === 0 && k === 0;
  return { date: d.toISOString().slice(0, 10), cond: rainy ? 'rain' : hot ? 'clear' : k % 2 ? 'partly' : 'clear', tmax: hot ? 44 : 24 + (i % 5), tmin: 14 + (i % 4), rain_mm: rainy ? 18.5 : 0, rain_prob: wxState.provider === 'met_no' ? null : rainy ? 85 : 5, wind_kmh: rainy ? 52 : 14 + (i % 9), gust_kmh: rainy ? 70 : 22 };
});
/** The health index bands (contract 0.15.435): the setting dashboard.health_bands, default 85 and 70, version 0 until the first save. */
/** The method of the dashboard forecast (contract 0.15.474): the setting dashboard.forecast_method, default mean, version 0 until the first save. */
let csState = { version: 0, source: 'snapshots', updated_at: null as string | null, updated_by: null as null };
const csView = () => ({ ...csState });
/** N-140 Ask (migration 3210, contract 0.15.3210): off by default; the door needs If-Match and a reason, like the API. */
let askState = { version: 0, enabled: false, tier: 'deterministic' as 'deterministic' | 'local_model', audit_all: true, confirm_query: true, max_question_chars: 2000, daily_questions_per_user: 100, require_citations: true, answer_language: 'auto' as 'auto' | 'ar' | 'en', extensions: { multi_step: { enabled: false, max_steps: 5, pause_after_steps: 0, require_confirm_before_write: true }, compare: { enabled: false, max_items: 4, allow_export: true, delta_threshold_pct: 0 }, report_from_chat: { enabled: false, formats: ['markdown'] as ('markdown' | 'text')[] }, convert: { enabled: false, targets: ['task', 'issue', 'decision'] as ('task' | 'issue' | 'decision')[], duplicate_check: true, default_due_days: 7 }, glossary: { enabled: false, version: 1, custom_terms: [] as { term: string; ar: string; en: string; synonyms?: string[] }[] }, save_share: { enabled: false, allow_share: false, allow_external_share: false, retention_days: 90, share_expiry_days: 30, max_shares_per_chat: 20 }, research: { enabled: false, max_subquestions: 5, require_sources: true, allow_external: false, max_sources: 20 }, writing: { enabled: false, modes: ['draft', 'rewrite', 'summarize', 'translate'] as ('draft' | 'rewrite' | 'summarize' | 'translate')[], max_chars: 20000 }, voice: { enabled: false, input: true, output: true } }, experience: { header: true, command_palette: true, contextual: true, connect: true, reports: true, records: true, tables: true, centres: true, mobile_entry: true, quick_actions: true, feedback: true, visibility: { show: true, position: 'header_end' as const, size: 'md' as const, shortcut: 'ctrl+shift+k' as const, excluded_surfaces: [] as string[] } }, updated_at: null as string | null };
const askPublic = () => ({ enabled: askState.enabled, tier: askState.tier, confirm_query: askState.confirm_query, max_question_chars: askState.max_question_chars, daily_questions_per_user: askState.daily_questions_per_user, require_citations: askState.require_citations, answer_language: askState.answer_language, extensions: askState.extensions, experience: askState.experience });
const askView = () => ({ ...askPublic(), audit_all: askState.audit_all, updated_at: askState.updated_at, updated_by: null, version: askState.version, can_edit: isAdmin() });
let fmState = { version: 0, method: 'mean', updated_at: null as string | null, updated_by: null as null };
const fmView = () => ({ ...fmState });
/** The portfolio rollup (PMO-01, reusing the portfolio layer of #1938/#1945/#2488/#3488/#3096): the setting dashboard.portfolio, off until an admin saves it on; the rollup is the two demo projects below, whose best/worst sites are real mock site codes (TR101, BG105, TR108, TR115). */
const portfolioSettingsView = () => ({ ...portfolioState });
/** Exception-first settings (dashboard.portfolio_exceptions): same audited pattern as dashboard.portfolio — admin PUT, reason, If-Match version, updated_at/updated_by. Defaults match PMO_EXCEPTION_DEFAULTS in api/pmo.ts. */
let exceptionState = { enabled: false, spi_threshold: 0.9, lag_pp_threshold: 10, site_lag_pp_threshold: 25, decision_window_days: 7, max_items: 10, ordering: 'severity' as 'severity' | 'next_date' | 'lag', include_regions: true, include_unassigned: true, freshness_warn_days: 7, perf_p95_budget_ms: 300, version: 0, updated_at: null as string | null, updated_by: null as null };
const exceptionSettingsView = () => ({ ...exceptionState });
// Portfolio insight (10947): off by default; data doors answer 404 not_found while off, like the database gate.
let insightState = { settings: { enabled: false, benchmark_min_sample: 3, capability_target_maturity: 3, coverage_default_radius_km: 5, engagement_overdue_days: 7, contractor360_min_sample: 3, notify_admins: true }, version: 0, updated_at: null as string | null };
const insightView = () => ({ settings: { ...insightState.settings }, version: insightState.version, updated_at: insightState.updated_at });
const insightGate = () => (insightState.settings.enabled ? null : problem(404, 'not_found', 'Portfolio insight is off.'));
const PMO_ROLLUP = {
  ref_date: '2026-11-19',
  projects: [
    { project: { id: '00000000-0000-0000-0000-0000000000aa', code: 'program', name_en: 'Program', name_ar: 'البرنامج' }, sites: 12, progress_pct: 55.2, planned_pct: 60.1, spi: 0.918, rag: 'amber' as const, regions: [
      { region_id: 1, code: 'TR', name_en: 'Tripoli', name_ar: 'طرابلس', sites: 7, progress_pct: 58.0, planned_pct: 60.0, spi: 0.967 },
      { region_id: 5, code: 'BG', name_en: 'Benghazi', name_ar: 'بنغازي', sites: 5, progress_pct: 51.3, planned_pct: 60.3, spi: 0.851 },
    ], best_site: { site_code: 'TR101', progress_pct: 88.5 }, worst_site: { site_code: 'BG105', progress_pct: 21.0 } },
    { project: { id: '00000000-0000-0000-0000-0000000000ab', code: 'north', name_en: 'North', name_ar: 'الشمال' }, sites: 4, progress_pct: 41.0, planned_pct: 55.0, spi: 0.745, rag: 'red' as const, regions: [
      { region_id: 1, code: 'TR', name_en: 'Tripoli', name_ar: 'طرابلس', sites: 4, progress_pct: 41.0, planned_pct: 55.0, spi: 0.745 },
    ], best_site: { site_code: 'TR108', progress_pct: 63.0 }, worst_site: { site_code: 'TR115', progress_pct: 18.0 }, owner: { id: '00000000-0000-4000-8000-0000000000a1', display_name: 'Demo Admin' }, team_code: 'CW-NORTH', go_live_date: '2026-12-20' },
  ],
};
const PMO_PORTFOLIOS_ROLLUP = {
  ref_date: '2026-11-19',
  portfolios: [
    { portfolio: { id: '00000000-0000-0000-0000-0000000000ac', code: 'prog-portfolio', name_en: 'Programme portfolio', name_ar: 'محفظة البرنامج' }, sites: 12, progress_pct: 55.2, planned_pct: 60.1, spi: 0.918, rag: 'amber' as const, projects: [PMO_ROLLUP.projects[0]], best_project: { code: 'program', progress_pct: 55.2 }, worst_project: { code: 'program', progress_pct: 55.2 } },
  ],
  unassigned: { sites: 4, progress_pct: 41.0, planned_pct: 55.0, spi: 0.745, projects: [PMO_ROLLUP.projects[1]] },
};
let bandsState = { version: 0, green: 85, amber: 70, updated_at: null as string | null, updated_by: null as null };
let shwState = { version: 0, tasks: 40, docs: 20, snags: 25, delay: 15, updated_at: null as string | null, updated_by: null as null };
const bandsView = () => ({ ...bandsState });
/** Outbound notifications (contract 0.15.475): the switch is OFF by default, no destination, version 0 until the first save. */
type InSrc = import('@/api/inbound').InboundSource;
let inState = { sources: [] as InSrc[] };
const inView = () => ({ sources: inState.sources });
type ObDest = { id: string; kind: string; label: string; target: string; has_secret: boolean; events: string[]; registers: string[]; active: boolean; archived_at: string | null; updated_at: string; queued: number; dead: number };
let obState = { version: 0, enabled: false, destinations: [] as ObDest[] };
const obView = () => ({ enabled: obState.enabled, locked: false, version: obState.version, event_kinds: ['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved', 'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted', 'bi_dataset_changed', 'approval_due', 'sla_escalation', 'record_rejected', 'gate_passed', 'record_cancelled', 'sla_not_started', 'sla_missing_attachment', 'sla_near_max', 'sla_exceeded', 'sla_record_breach', 'sla_record_warning', 'sla_record_overdue', 'sla_task_warning', 'sla_task_overdue', 'due_date', 'due_date_overdue', 'due_date_escalation', 'expiry_radar', 'team_safety_cert', 'alert_rule', 'snag_raised', 'snag_closed', 'risk_raised', 'risk_changed', 'attendance_punched'], register_keys: ['issues', 'risks', 'permits'], destinations: obState.destinations });
type ObChannel = { channel: string; enabled: boolean; provider: 'default' | 'custom'; definition?: Record<string, unknown>; sender: string; has_key: boolean; to_recipient: boolean; templates: Record<string, string>; max_attempts: number; backoff_minutes: number[]; version: number; updated_at: string; queued: number; held: number; sent_24h: number; dead_24h: number; last_error: string | null };
const chInit = (): ObChannel[] => (['whatsapp', 'sms', 'telegram', 'mock'] as const).map((channel) => ({ channel, enabled: false, provider: 'default', sender: '', has_key: false, to_recipient: false, templates: {}, max_attempts: 3, backoff_minutes: [1, 5, 30], version: 1, updated_at: '2026-12-01T09:00:00Z', queued: 0, held: 0, sent_24h: 0, dead_24h: 0, last_error: null }));
let chState = chInit();
/** The channels the organisation sends to the recipient on (the person's own phone): on, with the switch on. Read by the personal notification mock. */
export const outboundRecipientChannels = (): ('whatsapp' | 'sms')[] => chState.filter((c) => c.enabled && c.to_recipient && (c.channel === 'whatsapp' || c.channel === 'sms')).map((c) => c.channel as 'whatsapp' | 'sms');
const chView = () => ({ master_enabled: obState.enabled, locked: false, channels: chState });

/** Goals (contract 0.15.160): the list in memory; the progress is a fixed demo count against each goal. */
const GOALS_CATALOGUE = {
  metrics: [{ code: 'MS1', label_en: 'Site acceptance', label_ar: 'قبول الموقع' }, { code: 'MS6', label_en: 'On-Air', label_ar: 'الربط On-Air' }],
  regions: [{ id: 1, code: 'R1', name_en: 'Region 1', name_ar: 'منطقة 1' }, { id: 5, code: 'R5', name_en: 'Region 5', name_ar: 'منطقة 5' }],
  periods: ['month', 'quarter', 'year'],
};
type MockGoal = { id: string; name_en: string; name_ar?: string | null; metric: string; region_id?: number | null; period: 'month' | 'quarter' | 'year'; target: number; active?: boolean };
let goalsState = { version: 0, goals: [] as MockGoal[], updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string } };
const goalsView = () => ({ ...goalsState, catalogue: GOALS_CATALOGUE });
const goalsProgress = () => goalsState.goals.filter((g) => g.active !== false).map((g) => {
  const actual = Math.min(g.target, 3), percent = Math.round((1000 * actual) / g.target) / 10;
  return { id: g.id, name_en: g.name_en, name_ar: g.name_ar ?? null, metric: g.metric, region_id: g.region_id ?? null, period: g.period, period_start: '2026-11-01', period_end: '2026-11-30', target: g.target, actual, percent, expected_percent: 90, status: (percent >= 100 ? 'achieved' : percent >= 90 ? 'on_track' : percent >= 75 ? 'at_risk' : 'behind') as 'achieved' | 'on_track' | 'at_risk' | 'behind' };
});

/** GET /settings/sla-tasks and PUT /settings/sla-tasks/:task/no-sla (contract 0.15.85): demo tasks, one per status, one in the open draft. */
type MockSlaTask = { task_code: string; name_en: string; name_ar: string | null; stage_code: string; workflow_version: number; in_draft: boolean; mode: 'set' | 'none' | 'undecided'; none_reason: string | null; min_working_days: number | null; max_working_days: number | null; start_event: string | null; unit: string | null };
const SLA_TASKS: MockSlaTask[] = [
  { task_code: 'A1', name_en: 'Site survey', name_ar: null, stage_code: 'MS1', workflow_version: 1, in_draft: false, mode: 'set', none_reason: null, min_working_days: 2, max_working_days: 4, start_event: 'PRED', unit: 'working' },
  { task_code: 'A2', name_en: 'TSSR approval', name_ar: null, stage_code: 'MS1', workflow_version: 1, in_draft: false, mode: 'undecided', none_reason: null, min_working_days: null, max_working_days: null, start_event: null, unit: null },
  { task_code: 'B1', name_en: 'Information step', name_ar: null, stage_code: 'MS2', workflow_version: 1, in_draft: false, mode: 'none', none_reason: 'Information only', min_working_days: null, max_working_days: null, start_event: null, unit: null },
  { task_code: 'NEW9', name_en: 'Draft task', name_ar: null, stage_code: 'MS2', workflow_version: 2, in_draft: true, mode: 'undecided', none_reason: null, min_working_days: null, max_working_days: null, start_event: null, unit: null },
];
const slaCounts = () => ({ total: SLA_TASKS.length, set: SLA_TASKS.filter((x) => x.mode === 'set').length, none: SLA_TASKS.filter((x) => x.mode === 'none').length, undecided: SLA_TASKS.filter((x) => x.mode === 'undecided').length, in_draft: SLA_TASKS.filter((x) => x.in_draft).length });

/** GET/PUT/POST /recycle-bin (contract 0.15.98): demo voided records. */
const BIN = {
  retention_days: 90, version: 1,
  items: [
    { id: '00000000-0000-4000-8000-0000000000a1', register_key: 'procurement', register_name_en: 'Procurement', register_name_ar: null, label: 'GN-0012 / Procurement v1', site_id: null, site_code: 'GN-0012', version: 4, version_no: 1, voided_at: '2026-11-20T09:00:00.000Z', voided_by: null, voided_by_name: 'Demo Admin', void_reason: 'Entered on the wrong site', restorable_until: '2027-02-18T09:00:00.000Z', blocked: null as string | null },
    { id: '00000000-0000-4000-8000-0000000000a2', register_key: 'gecol', register_name_en: 'GECOL', register_name_ar: null, label: 'GN-0031 / GECOL v1', site_id: null, site_code: 'GN-0031', version: 3, version_no: 1, voided_at: '2026-11-22T09:00:00.000Z', voided_by: null, voided_by_name: 'Demo Admin', void_reason: 'Duplicate', restorable_until: '2027-02-20T09:00:00.000Z', blocked: 'site_slot_taken' },
  ],
};

/** GET /matrix/coverage (contract 0.15.94): demo numbers only. */
const MATRIX_COVERAGE = {
  workflow_version: 1,
  as_of: '2026-11-27T12:00:00.000Z',
  regions: [{ id: 1, code: 'R1', name_en: 'Region 1', name_ar: null }, { id: 2, code: 'R2', name_en: 'Region 2', name_ar: null }],
  summary: { cells: 8, ok: 5, empty: 2, no_active_holder: 1 },
  modules_without_grants: [{ module_key: 'invoices', name_en: 'Invoices', registers: [{ register_key: 'invoices', name_en: 'Invoices', name_ar: 'الفواتير' }] }],
  rows: [
    { kind: 'stage', code: 'MS1', name_en: 'Site acquisition', name_ar: null, module: 'sites', gaps: 1, cells: [
      { region_id: 1, level_code: 'L1', source: 'default', assignees: 1, holders: 2, status: 'ok' }, { region_id: 1, level_code: 'L2', source: 'default', assignees: 1, holders: 1, status: 'ok' },
      { region_id: 2, level_code: 'L1', source: 'region', assignees: 1, holders: 1, status: 'ok' }, { region_id: 2, level_code: 'L2', source: 'none', assignees: 0, holders: 0, status: 'empty' } ] },
    { kind: 'register', code: 'gecol', name_en: 'GECOL', name_ar: null, module: 'gecol', gaps: 2, cells: [
      { region_id: 1, level_code: 'L1', source: 'default', assignees: 1, holders: 0, status: 'no_active_holder' }, { region_id: 1, level_code: 'L2', source: 'default', assignees: 1, holders: 1, status: 'ok' },
      { region_id: 2, level_code: 'L1', source: 'none', assignees: 0, holders: 0, status: 'empty' }, { region_id: 2, level_code: 'L2', source: 'default', assignees: 1, holders: 1, status: 'ok' } ] },
  ],
};

/** Preventive-maintenance schedules (contract 0.15.161): the list in memory; "Create draft" only moves the next due date (the mock saves no record). */
type MockPm = { id: string; name_en: string; name_ar?: string | null; register_key: string; site_id?: string | null; record_type?: string | null; data: Record<string, unknown>; every: number; unit: 'week' | 'month'; next_due: string; active?: boolean; last_generated_at?: string; last_record_id?: string };
let pmState = { version: 0, schedules: [] as MockPm[], updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string } };
const PM_CATALOGUE = { registers: [{ key: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات', site_scoped: false }], units: ['week', 'month'] };
const pmView = () => ({ ...pmState, today: tripoliToday(), catalogue: PM_CATALOGUE });

const DR = { default: 'first' as 'first' | 'last', registers: {} as Record<string, 'first' | 'last'>, version: 1, updated_at: null as string | null };
const dupRowsView = () => ({ default: DR.default, registers: DR.registers, updated_at: DR.updated_at, updated_by: null, version: DR.version, can_edit: viewer()?.key === 'admin' || !!viewer()?.nav.includes('settings') });
/** 0.15.731: API tokens (off by default) and the tokens, kept in memory. A token is read-only with an end date; the secret is shown once. */
const tokCfg: { enabled: boolean; max_days: number; max_per_user: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, max_days: 90, max_per_user: 5, version: 1, updated_at: null, updated_by: null };
const TOKEN_SCOPES = ['sites:read', 'registers:read', 'dashboard:read', 'reports:read', 'warehouse:read', 'as_built:read'];
type TokRow = { id: string; owner_id: string; name: string; prefix: string; scopes: string[]; expires_at: string; created_at: string; last_used_at: string | null; revoked_at: string | null; revoke_reason: string | null };
const tokRows: TokRow[] = [];
const tokView = () => ({ ...tokCfg, scopes: TOKEN_SCOPES, can_edit: true });
const tokDto = (k: TokRow) => ({ id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, expires_at: k.expires_at, created_at: k.created_at, last_used_at: k.last_used_at, revoked_at: k.revoked_at,
  revoke_reason: k.revoke_reason, owner: { id: k.owner_id, display_name: viewer()?.name ?? '', employee_id: viewer()?.employee_id ?? null }, state: k.revoked_at ? 'revoked' : new Date(k.expires_at) <= new Date() ? 'expired' : 'active' });
/** Migration 1701: the BI feed (off by default). The setting is System-Admin-only; only a named owner may list the datasets while the feed is on. Kept in db().cfg so resetDb clears it. */
interface BiCfg { enabled: boolean; row_cap: number; daily_calls: number; owner_ids: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }
const BI = (): BiCfg => { const c = C() as ReturnType<typeof C> & { biFeed?: BiCfg }; return (c.biFeed ??= { enabled: false, row_cap: 1000, daily_calls: 0, owner_ids: [], version: 1, updated_at: null, updated_by: null }); };
const BI_DATASETS = [
  { key: 'reports.weekly_status', group: 'reports', title_en: 'Weekly status', title_ar: 'الحالة الأسبوعية' },
  { key: 'reports.contractor_performance', group: 'reports', title_en: 'Contractor performance', title_ar: 'أداء المقاولين' },
];
// ------------------------------------------------------------------ migration 1843: the masking list
interface MaskedField { field: string; scope: 'ai' | 'feed' | 'both'; note_en: string; note_ar: string }
interface MaskCfg { fields: MaskedField[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }
const MASK_SEED: MaskedField[] = [
  { field: 'national_id', scope: 'both', note_en: 'National id number', note_ar: 'الرقم الوطني' },
  { field: 'phone', scope: 'both', note_en: 'Phone number', note_ar: 'رقم الهاتف' },
  { field: 'email', scope: 'both', note_en: 'Email address', note_ar: 'البريد الإلكتروني' },
];
const MASK = (): MaskCfg => { const c = C() as ReturnType<typeof C> & { maskedFields?: MaskCfg }; return (c.maskedFields ??= { fields: MASK_SEED.map((f) => ({ ...f })), version: 1, updated_at: null, updated_by: null }); };
const maskView = () => ({ ...MASK(), can_edit: isAdmin() });

const biView = () => ({ ...BI(), owners: BI().owner_ids.map((id) => { const s = STAFF.find((x) => uid(x.employee_id) === id); return s ? staffRef(s) : { id, display_name: id, employee_id: null }; }), can_edit: isAdmin() });

// N-062 (0833): the switch of comment replies and field comments (on by default); handlers.sites.ts and handlers.x.ts read it through commentThreadsOn()
// N-062 (0833): the switch of comment replies and field comments (on by default), kept in commentThreads.ts for the comment handlers

// Report2 F5/F6/F7 coverage mock: badges, SQL-only keys and backend doors without UI.
const coverageDoors = [
  { door: 'delivery_retry', kind: 'sql', ui_route: null, label_en: 'Delivery retry', label_ar: 'إعادة محاولة التسليم' },
  { door: 'automation_health_json', kind: 'sql', ui_route: '/settings/data/health', label_en: 'Automation health', label_ar: 'صحة الأتمتة' },
];
const coverageView = () => ({
  switches: { items: [
    { key: 'observability.client_errors', description: 'Client error receiver', on: true, badge_en: 'On', badge_ar: 'مفعّل', default: 'off' },
    { key: 'mail.enabled', description: 'Mail sending', on: false, badge_en: 'Off', badge_ar: 'معطّل', default: 'off' },
  ] },
  settings: { total: 2, sql_only: 1, items: [
    { key: 'legacy.sql_only_key', description: 'SQL-only example', page_route: null, sql_only: true },
    { key: 'mail.enabled', description: 'Mail sending', page_route: '/settings/alerts/mail', sql_only: false },
  ] },
  backend: { total: coverageDoors.length, without_ui: coverageDoors.filter((d) => !d.ui_route).length, items: coverageDoors },
});
/** 0.15.5073 (FT-32 PART 2): the App Marketplace approval workflow and the release records. State persists across tests of one file; the seeded rows belong to other people. */
type MpaReq = { id: string; card_key: string; action: string; release_id: string | null; requested_by: string; requester_name: string; note: string | null; status: string; created_at: string; expires_at: string; decided_by: string | null; decider_name: string | null; decided_at: string | null; decision_reason: string | null; applied_by: string | null; applier_name: string | null; applied_at: string | null; row_version: number };
type MpaRel = { id: string; card_key: string; version: string; fingerprint: string | null; compat_min: string | null; compat_max: string | null; changelog_en: string | null; changelog_ar: string | null; scan_status: string; scan_result: string | null; scanned_at: string | null; depends_on: string[]; conflicts: string[]; enabled: boolean; released_by_name: string | null; released_at: string; row_version: number };
const MPA_SYSTEM_CONTRACT = 5072;
let mpaSettings = { request_ttl_days: 30, alerts: true, retention_days: 365, version: 1 };
let mpaReqs: MpaReq[] = [];
let mpaRels: MpaRel[] = [];
export const resetMarketplaceApprovalsMock = () => {
  mpaSettings = { request_ttl_days: 30, alerts: true, retention_days: 365, version: 1 };
  const iso = '2026-12-06T06:00:00.000Z';
  mpaReqs = [{ id: uid('7301'), card_key: 'switch:weather', action: 'install', release_id: null, requested_by: uid('7001'), requester_name: 'Sara', note: 'Needed for the site map', status: 'open', created_at: iso, expires_at: '2027-01-05T06:00:00.000Z', decided_by: null, decider_name: null, decided_at: null, decision_reason: null, applied_by: null, applier_name: null, applied_at: null, row_version: 1 }];
  mpaRels = [
    { id: uid('7401'), card_key: 'switch:weather', version: '1.0.0', fingerprint: 'sha256:aaaa1111bbbb2222', compat_min: '0.15.5000', compat_max: '0.15.5999', changelog_en: 'First release.', changelog_ar: 'الإصدار الأول.', scan_status: 'scan_pass', scan_result: 'gitleaks, semgrep and grype clean', scanned_at: iso, depends_on: [], conflicts: [], enabled: false, released_by_name: 'System Admin', released_at: iso, row_version: 1 },
    { id: uid('7402'), card_key: 'switch:outbound', version: '2.0.0', fingerprint: 'sha256:cccc3333dddd4444', compat_min: '0.15.6000', compat_max: null, changelog_en: null, changelog_ar: null, scan_status: 'scan_fail', scan_result: 'one high finding', scanned_at: iso, depends_on: [], conflicts: [], enabled: false, released_by_name: 'System Admin', released_at: iso, row_version: 1 },
  ];
};
resetMarketplaceApprovalsMock();
const mpaCompat = (r: MpaRel): string[] => {
  const why: string[] = [];
  const num = (v: string | null) => (v ? Number(v.split('.')[2]) : null);
  const lo = num(r.compat_min); const hi = num(r.compat_max);
  if (lo !== null && MPA_SYSTEM_CONTRACT < lo) why.push(`The system contract is below the minimum ${r.compat_min}.`);
  if (hi !== null && MPA_SYSTEM_CONTRACT > hi) why.push(`The system contract is above the maximum ${r.compat_max}.`);
  if (r.scan_status !== 'scan_pass') why.push('The security scan of this release has not passed.');
  if (r.scan_status === 'scan_pass' && (!r.fingerprint || !r.scan_result || !r.scanned_at)) why.push('The security scan record has no evidence (fingerprint, result, date).');
  for (const d of r.depends_on) if (!mpaRels.some((x) => x.card_key === d && x.enabled && x.scan_status === 'scan_pass')) why.push(`Dependency ${d} has no enabled, scanned release.`);
  return why;
};
const mpaRelView = (r: MpaRel) => { const why = mpaCompat(r); return { ...r, compatible: why.length === 0, compat_reasons: why }; };
const mpaMe = () => uid(viewer()?.employee_id ?? '9999');
const mpaExpire = () => { const now = Date.now(); for (const r of mpaReqs) if (r.status === 'open' && Date.parse(r.expires_at) < now) { r.status = 'expired'; r.decided_at = new Date().toISOString(); r.row_version += 1; } };

/** PMO bundle J-2 (contracts 0.15.9670-0.15.9677): the path and automation mock state (one on-prem installation). */
interface PmoPathTickRow { code: string; name_en: string; name_ar: string; enabled: boolean; schedule: string; last_run_at: string | null; last_result: Record<string, unknown> | null }
interface PmoPathFlowRow { id: string; code: string; name_en: string; name_ar: string; kind: string; trigger: Record<string, unknown>; actions: Record<string, unknown>[]; enabled: boolean; version: number; created_at: string; updated_at: string }
const PP = () => (C() as ReturnType<typeof C> & { pmoPath?: {
  settings: { version: number; demand: { intake_max_open_per_site: number; auto_create: boolean; dedup_window_days: number }; gates: { notify_on_decision: boolean; due_default_days: number; late_threshold_days: number; kill_requires_manual_execution: boolean }; automation: { enabled: boolean }; ticks: { contract: { notice_days: number; auto_terminate_expired: boolean }; portfolio_review: { cadence_days: number; notice_days: number; escalation_days: number; notify_board: boolean; include_benefits: boolean; include_gates: boolean; include_finance: boolean; include_demands: boolean } }; governance: { board_seat_default: string }; approvals: { pmo_areas_enabled: boolean } };
  metrics: { demands_by_status: Record<string, number>; demands_total: number; projects_from_demands: number; gate_decisions_total: number; gate_deliveries: Record<string, number>; gate_kill_recorded: number; gate_hold_recorded: number; automation_flows: number; automation_flows_enabled: number; automation_fires: number; tick_runs_24h: Record<string, number>; settlements_by_status: Record<string, number>; last_reconciliation: Record<string, unknown> | null; measured_at: string };
  ticks: PmoPathTickRow[];
  flows: PmoPathFlowRow[];
  settlements: { id: string; allocation_id: string; site_id: string; status: string; amount: number | null; currency: string; settled_at: string | null; void_reason: string | null; version: number; created_at: string; allocation_status: string; allocation_skill: string }[];
  dues: { id: string; gate_key: string; subject_kind: string; subject_id: string; due_date: string; status: string; computed_status: string; days_until: number }[];
  reviews: { id: string; portfolio_id: string | null; cycle_key: string; period_start: string; period_end: string; due_date: string; status: string; scope: Record<string, unknown>; outcome: string | null; rationale: string | null; conditions: string | null; decided_by: string | null; decided_at: string | null }[];
  recRuns: { id: string; run_date: string; entries_total: number; matched_total: number; unmatched_total: number; overrun_checked: boolean; overrun_reason: string | null; result: Record<string, unknown>; created_at: string }[];
} }).pmoPath ??= {
  settings: { version: 1, demand: { intake_max_open_per_site: 5, auto_create: true, dedup_window_days: 90 }, gates: { notify_on_decision: true, due_default_days: 14, late_threshold_days: 7, kill_requires_manual_execution: true }, automation: { enabled: false }, ticks: { contract: { notice_days: 30, auto_terminate_expired: false }, portfolio_review: { cadence_days: 90, notice_days: 14, escalation_days: 7, notify_board: true, include_benefits: true, include_gates: true, include_finance: true, include_demands: true } }, governance: { board_seat_default: "member" }, approvals: { pmo_areas_enabled: true } },
  metrics: { demands_by_status: { submitted: 1, accepted: 1 }, demands_total: 2, projects_from_demands: 1, gate_decisions_total: 1, gate_deliveries: { delivered: 1 }, gate_kill_recorded: 0, gate_hold_recorded: 0, automation_flows: 1, automation_flows_enabled: 0, automation_fires: 0, tick_runs_24h: {}, settlements_by_status: { pending: 1 }, last_reconciliation: null, measured_at: "2026-12-11T00:00:00.000Z" },
  ticks: ([
    ["risk_snapshot", "Risk snapshot", "لقطة المخاطر"],
    ["contract_expiry", "Contract expiry", "انتهاء العقود"],
    ["allocation_expiry", "Allocation expiry", "انتهاء التخصيصات"],
    ["finance_overrun", "Financial overrun", "تجاوز مالي"],
    ["benefit_review_due", "Benefit review due", "مراجعة المنافع المستحقة"],
    ["gate_due", "Gate due", "استحقاق البوابات"],
    ["portfolio_review", "Portfolio review cycle", "دورة مراجعة المحفظة"],
  ] as const).map(([code, name_en, name_ar]) => ({ code, name_en, name_ar, enabled: false, schedule: "daily", last_run_at: null, last_result: null })),
  flows: [{ id: "00000000-0000-0000-0000-000000000001", code: "pmo-demand-accepted-demo", name_en: "Demo demand accepted", name_ar: "قبول طلب تجريبي", kind: "demand_accepted", trigger: { kind: "pmo_event", event: "demand_accepted" }, actions: [{ type: "notify", audience: { type: "explicit" }, title_en: "Demand accepted", title_ar: "قُبل الطلب", body_en: "The demand was accepted.", body_ar: "قُبل الطلب." }], enabled: false, version: 1, created_at: "2026-12-11T00:00:00.000Z", updated_at: "2026-12-11T00:00:00.000Z" }],
  settlements: [{ id: "00000000-0000-0000-0000-000000000002", allocation_id: "00000000-0000-0000-0000-000000000003", site_id: "00000000-0000-0000-0000-000000000004", status: "pending", amount: null, currency: "LYD", settled_at: null, void_reason: null, version: 1, created_at: "2026-12-11T00:00:00.000Z", allocation_status: "committed", allocation_skill: "pm" }],
  dues: [{ id: "00000000-0000-0000-0000-000000000005", gate_key: "plan", subject_kind: "site", subject_id: "00000000-0000-0000-0000-000000000004", due_date: "2026-12-14", status: "at_risk", computed_status: "at_risk", days_until: 3 }],
  recRuns: [],
  reviews: [{ id: "00000000-0000-0000-0000-000000000006", portfolio_id: null, cycle_key: "estate:2026-10-01:90", period_start: "2026-10-01", period_end: "2026-12-29", due_date: "2026-12-29", status: "open", scope: { benefits: { basis: "live", due: 1 }, gates: { basis: "live", due_or_late: 1 } }, outcome: null, rationale: null, conditions: null, decided_by: null, decided_at: null }],
};
const ppTicks = () => ({ ticks: PP().ticks, runs_24h: PP().ticks.reduce((n, t) => n + (t.last_run_at ? 1 : 0), 0) });
const ppFlows = () => ({ flows: PP().flows, kinds: ppKinds() });
const ppKinds = () => ([
  { kind: "gate_decided", name_en: "Gate decided", name_ar: "صدر قرار بوابة", event: "gate_decided", subject: "stage_gate_decision", dedupe: "decision", notify_kind: "pmo_gate_decision", description_en: "A stage gate decision was recorded for a project or a site.", description_ar: "سُجِّل قرار بوابة مرحلة لمشروع أو موقع." },
  { kind: "demand_accepted", name_en: "Demand accepted", name_ar: "قُبل طلب", event: "demand_accepted", subject: "pmo_demand", dedupe: "demand", notify_kind: "pmo_demand_accepted", description_en: "A demand was accepted and exactly one project was created for it.", description_ar: "قُبل طلب وأُنشئ له مشروع واحد بالضبط." },
] as const);
const ppGovernance = () => ({
  current: "controlling",
  types: ([
    ["supportive", "project", false, false, "project", "The project decides; the PMO advises and supports.", "المشروع يقرر؛ ومكتب إدارة المشاريع يرشد ويدعم."],
    ["controlling", "pmo_approval", true, false, "pmo", "The PMO members approve; the project executes.", "أعضاء مكتب إدارة المشاريع يعتمدون؛ والمشروع ينفذ."],
    ["directive", "pmo_decides", true, true, "pmo", "The PMO office decides and manages directly.", "مكتب إدارة المشاريع يقرر ويدير مباشرة."],
    ["strategic", "portfolio_board", true, false, "portfolio_board", "The named portfolio-board members decide; the PMO coordinates.", "أعضاء مجلس المحفظة المسمّون يقررون؛ ومكتب إدارة المشاريع ينسق."],
  ] as const).map(([type, approval_routing, compliance_mandatory, direct_management, decision_rights, description_en, description_ar]) => ({ type, approval_routing, compliance_mandatory, direct_management, decision_rights, description_en, description_ar })),
});
const ppAreas = () => {
  const rows = ([
    ["workflow_task", "workflow_steps", "action", "level", "Workflow tasks", "مهام سير العمل"],
    ["register_record", "register_records", "state", "level", "Register records", "سجلات السجلات"],
    ["snag", "snags", "status", "level", "Snags", "الملاحظات"],
    ["snag_evidence", "snag_photos", "evidence_status", "single", "Snag evidence", "أدلة الملاحظات"],
    ["document_slot", "document_slots", "status", "single", "Document slots", "مستندات"],
    ["site_draft", "site_drafts", "status", "single", "Site drafts", "مسودات المواقع"],
    ["form_template", "library_form_templates", "status", "single", "Library form templates", "قوالب النماذج"],
    ["data_reset", "data_reset_requests", "status", "single", "Data reset requests", "طلبات إعادة ضبط البيانات"],
    ["access_request", "access_requests", "status", "single", "Access requests", "طلبات الوصول"],
    ["delay_period", "task_delay_periods", "status", "single", "Delay periods", "فترات التأخير"],
    ["structure_proposal", "structure_proposals", "status", "single", "Structure proposals", "مقترحات الهيكل"],
    ["import_intake", "intake_staged", "status", "single", "Master import intake", "استلام الاستيراد"],
    ["import_batch", "import_batches", "status", "level", "Template import batches", "دفعات استيراد القوالب"],
    ["email_change", "email_change_requests", "status", "single", "Email change requests", "طلبات تغيير البريد"],
    ["phone_change", "phone_change_requests", "status", "single", "Phone change requests", "طلبات تغيير الهاتف"],
    ["admin_override", "admin_overrides", "kind", "bypass", "Direct and historical approval", "الاعتماد المباشر والتاريخي"],
    ["pmo_demand", "pmo_demands", "status", "level", "PMO demands", "طلبات مكتب إدارة المشاريع"],
    ["pmo_stage_gate", "pmo_stage_gate_decisions", "decision", "single", "PMO stage gates", "بوابات مراحل مكتب إدارة المشاريع"],
    ["pmo_allocation", "pmo_allocations", "status", "single", "PMO allocations", "تخصيصات مكتب إدارة المشاريع"],
    ["pmo_contract", "pmo_contracts", "state", "single", "PMO contracts", "عقود مكتب إدارة المشاريع"],
  ] as const).map(([key, table, state_col, kind, name_en, name_ar]) => ({ key, table, state_col, kind, name_en, name_ar }));
  return { areas: rows, pmo_areas: rows.filter((r) => r.key.startsWith("pmo_")) };
};

/** PMO-15 (migration 9614): the connector registry mock. Same contract as the API: each
 * connector carries a live probe; the effective state is probe-derived until an admin
 * sets one explicitly (admin_set), and a capability absent from the database stays
 * pending/unmerged_dependency even if an admin stored another state (the stored state
 * takes effect once the capability is present). */
type PmoMockConnector = { key: string; kind: string; display_name_en: string; display_name_ar: string; source_pr: number | null; source_ref: string | null; state: string; health: string; error_code: string | null; error_message: string | null; error_since: string | null; last_seen_at: string | null; sort_order: number; updated_at: string; probe_present: boolean; admin_set?: boolean };
const pmoConnectors: PmoMockConnector[] = [
  { key: 'erp', kind: 'erp', display_name_en: 'ERP', display_name_ar: 'نظام تخطيط الموارد', source_pr: 3862, source_ref: 'integration_links (#3862)', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The ERP integration capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 10, updated_at: '2026-12-15T00:00:00.000Z', probe_present: true },
  { key: 'dashboard', kind: 'erp_screens', display_name_en: 'Dashboard (ERP screens)', display_name_ar: 'لوحة التحكم (شاشات النظام)', source_pr: 3784, source_ref: 'ERP screens (#3784), web-only; state set by a settings admin', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The ERP screens are not confirmed present yet; a settings admin confirms them here.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 20, updated_at: '2026-12-15T00:00:00.000Z', probe_present: false },
  { key: 'connect', kind: 'connect', display_name_en: 'Connect', display_name_ar: 'الاتصال', source_pr: 3813, source_ref: 'Connect (#3812, #3813, #3814)', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The Connect capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 30, updated_at: '2026-12-15T00:00:00.000Z', probe_present: true },
  { key: 'mobile', kind: 'mobile', display_name_en: 'Mobile', display_name_ar: 'الجوال', source_pr: 3856, source_ref: 'Mobile (#3856); connect-mobile devices/push/sync', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The mobile capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 40, updated_at: '2026-12-15T00:00:00.000Z', probe_present: true },
  { key: 'odata_bi', kind: 'odata', display_name_en: 'OData / BI feed', display_name_ar: 'تغذية البيانات', source_pr: 3849, source_ref: 'OData/BI feed (#3849)', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The OData/BI feed capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 50, updated_at: '2026-12-15T00:00:00.000Z', probe_present: false },
];
const pmoConnectorView = (c: PmoMockConnector) => {
  const { admin_set, ...rest } = c;
  if (c.key === 'dashboard') return rest.state === 'pending' && rest.error_code === 'unmerged_dependency' ? { ...rest, error_code: 'missing_erp_contract' } : rest;
  if (!c.probe_present) return { ...rest, state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: `The ${c.display_name_en} capability is not present in this database yet.` };
  if (admin_set) return rest;
  if (c.key === 'erp') return { ...rest, state: 'not_configured', health: 'unknown', error_code: 'not_configured', error_message: 'ERP integration is present but no integration link is configured.' };
  return { ...rest, state: 'active', health: 'ok', error_code: null, error_message: null, error_since: null, last_seen_at: new Date().toISOString() };
};
const pmoConnectorsView = () => pmoConnectors.map(pmoConnectorView);
const PMO_WIRING_MODULES = [
  { key: 'entry', title: 'PMO entry + portfolio dashboard', pr: 3870, migration: 11614, status: 'verified', detail: 'All 2 probes exist in this database.', evidence: 'portfolio_insight_json(), portfolio_exceptions_json()' },
  { key: 'demand', title: 'Intake + scoring + funding + scenarios', pr: 3863, migration: 9612, status: 'pending', detail: 'None of its 3 probes exist in this database yet.', evidence: 'Missing: pmo_demands, pmo_demand_scores, pmo_funding_scenarios' },
  { key: 'gates', title: 'Stage gates + decision rights + maturity ladder', pr: 3871, migration: 9795, status: 'pending', detail: 'None of its 2 probes exist in this database yet.', evidence: 'Missing: pmo_stage_gate_definitions, pmo_stage_gate_decisions' },
  { key: 'allocation', title: 'Allocation + skills + levelling + request-and-commit', pr: 3868, migration: 9647, status: 'pending', detail: 'None of its 2 probes exist in this database yet.', evidence: 'Missing: pmo_allocations, pmo_allocation_simulations' },
  { key: 'risk', title: 'Cross-project risk response + aggregation', pr: 3869, migration: 9794, status: 'pending', detail: 'None of its 2 probes exist in this database yet.', evidence: 'Missing: pmo_risk_responses, pmo_risk_exposure_snapshots' },
  { key: 'wbs', title: 'WBS + what-if + resource-levelled scheduling', pr: 3873, migration: 9648, status: 'pending', detail: 'None of its 3 probes exist in this database yet.', evidence: 'Missing: pmo_wbs_nodes, pmo_wbs_dependencies, pmo_schedule_runs' },
  { key: 'finance', title: 'Finance (funding + currencies + CapEx/OpEx + ledger)', pr: 3872, migration: 9613, status: 'pending', detail: 'None of its 3 probes exist in this database yet.', evidence: 'Missing: pmo_funding_sources, pmo_ledger_entries, pmo_fx_rates' },
  { key: 'reports', title: 'Reports (metrics dictionary + OData v4 + scheduled)', pr: 3874, migration: 9649, status: 'pending', detail: 'None of its 2 probes exist in this database yet.', evidence: 'Missing: pmo_report_runs, pmo_reports_state()' },
  { key: 'exports', title: 'Export (site PDF package + bulk export)', pr: 3866, migration: 9630, status: 'pending', detail: 'None of its 1 probes exist in this database yet.', evidence: 'Missing: pmo_export_settings_json()' },
  { key: 'benefits', title: 'Benefits realization (BRM)', pr: 3864, migration: 9628, status: 'pending', detail: 'None of its 1 probes exist in this database yet.', evidence: 'Missing: benefits_realization_rules()' },
  { key: 'contracts', title: 'Contract lifecycle', pr: 3867, migration: 9636, status: 'pending', detail: 'None of its 2 probes exist in this database yet.', evidence: 'Missing: pmo_contracts, pmo_contract_events' },
  { key: 'pmo_type', title: 'PMO type + admin settings', pr: 3865, migration: 9629, status: 'pending', detail: 'None of its 2 probes exist in this database yet.', evidence: 'Missing: pmo_type_get(), pmo_types_all()' },
  { key: 'erp_silence', title: 'ERP verification fixes (alert muting)', pr: 3862, migration: 9793, status: 'verified', detail: 'All 2 probes exist in this database.', evidence: 'integration_links, integration_links_json()' },
];
const PMO_WIRING_LINKS = [
  { key: 'entry->demand', from: 'entry', to: 'demand', via: 'The entry page opens the intake of the picked project/site.', status: 'pending', detail: 'Waiting on the unverified end (entry: verified, demand: pending).', evidence: 'entry: verified; demand: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'demand->gates', from: 'demand', to: 'gates', via: 'An approved demand enters the first stage gate (idea) of the same site.', status: 'pending', detail: 'Waiting on the unverified end (demand: pending, gates: pending).', evidence: 'demand: pending; gates: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'gates->allocation', from: 'gates', to: 'allocation', via: 'A gate decision to go releases the allocation request of the same site.', status: 'pending', detail: 'Waiting on the unverified end (gates: pending, allocation: pending).', evidence: 'gates: pending; allocation: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'allocation->wbs', from: 'allocation', to: 'wbs', via: 'Committed allocations feed the WBS effort and skill of the same site.', status: 'pending', detail: 'Waiting on the unverified end (allocation: pending, wbs: pending).', evidence: 'allocation: pending; wbs: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'wbs->finance', from: 'wbs', to: 'finance', via: 'WBS work packages carry the cost class the finance ledger reconciles.', status: 'pending', detail: 'Waiting on the unverified end (wbs: pending, finance: pending).', evidence: 'wbs: pending; finance: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'finance->risk', from: 'finance', to: 'risk', via: 'Funding and ledger gaps surface as cross-project risk exposure.', status: 'pending', detail: 'Waiting on the unverified end (finance: pending, risk: pending).', evidence: 'finance: pending; risk: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'risk->reports', from: 'risk', to: 'reports', via: 'Risk exposure snapshots feed the metrics dictionary and the scheduled reports.', status: 'pending', detail: 'Waiting on the unverified end (risk: pending, reports: pending).', evidence: 'risk: pending; reports: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'reports->exports', from: 'reports', to: 'exports', via: 'A scheduled report run is what the site PDF package exports.', status: 'pending', detail: 'Waiting on the unverified end (reports: pending, exports: pending).', evidence: 'reports: pending; exports: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'exports->contracts', from: 'exports', to: 'contracts', via: 'The exported package carries the contract state (expiry, renewal) of the site.', status: 'pending', detail: 'Waiting on the unverified end (exports: pending, contracts: pending).', evidence: 'exports: pending; contracts: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'contracts->benefits', from: 'contracts', to: 'benefits', via: 'A contract delivers the benefits registered against the same site.', status: 'pending', detail: 'Waiting on the unverified end (contracts: pending, benefits: pending).', evidence: 'contracts: pending; benefits: pending', flow_proven: false, flow_rows: null as number | null },
  { key: 'benefits->pmo_type', from: 'benefits', to: 'pmo_type', via: 'Benefit reviews follow the governance of the current PMO type setting.', status: 'pending', detail: 'Waiting on the unverified end (benefits: pending, pmo_type: pending).', evidence: 'benefits: pending; pmo_type: pending', flow_proven: false, flow_rows: null as number | null },
];
const pmoConnectorIsGap = (c: { state: string; health: string; error_code: string | null }) =>
  Boolean(c.error_code) || c.state === 'paused' || c.state === 'down' || c.health !== 'ok';
const pmoGaps = () => PMO_WIRING_MODULES.filter((m) => m.status !== 'verified').length
  + PMO_WIRING_LINKS.filter((l) => l.status !== 'verified').length
  + pmoConnectorsView().filter(pmoConnectorIsGap).length;
const pmoWiringChecks: { id: string; checked_at: string; checked_by: string | null; kind: string; item_key: string; status: string; detail: string; evidence: string }[] = [];
const pmoWiringView = () => ({ checked_at: new Date().toISOString(), modules: PMO_WIRING_MODULES, links: PMO_WIRING_LINKS, connectors: pmoConnectorsView(), gaps: pmoGaps() });
const pmoErrorStatesView = () => {
  const errors = [
    ...PMO_WIRING_MODULES.filter((m) => m.status !== 'verified').map((m) => ({ scope: 'module', key: m.key, title: m.title, code: m.status === 'pending' ? 'unmerged_dependency' : 'data_unavailable', message: m.detail, pr: m.pr })),
    ...PMO_WIRING_LINKS.filter((l) => l.status !== 'verified').map((l) => ({ scope: 'link', key: l.key, title: l.key, code: l.status === 'pending' ? 'unmerged_dependency' : 'data_unavailable', message: l.detail, pr: null })),
    ...pmoConnectorsView().filter(pmoConnectorIsGap).map((c) => ({ scope: 'connector', key: c.key, title: c.display_name_en, title_ar: c.display_name_ar, code: c.error_code ?? (c.state === 'down' || c.health === 'down' ? 'connector_down' : 'data_unavailable'), message: c.error_message ?? `Connector is ${c.state} with health ${c.health}.`, pr: null })),
  ];
  return {
    unavailable: errors.length > 0,
    dashboard_rule: 'Show data-unavailable, never zero, for any module, link or connector that is not verified.',
    gaps: pmoGaps(),
    errors,
  };
};
/** PMO bundle J-3 (contracts 0.15.9680-0.15.9686): the baseline and measurement mock state. */
interface PmoBaselineEntry { site_id: string; milestone_code: string; baseline_date: string | null }
interface PmoBaselineCostRow { site_id: string; currency: string; planned_cost: number }
interface PmoBaselineVersionRow { id: string; version: number; label: string; status: 'draft' | 'approved' | 'superseded'; cut_off_date: string | null; approved_at: string | null; approved_by: string | null; project_id: string | null; entries: PmoBaselineEntry[]; costs: PmoBaselineCostRow[] }
interface PmoFinancialPeriodRow { id: string; code: string; label: string; start_date: string; end_date: string; currency: string; status: 'open' | 'closed'; created_at: string }
interface PmoScenarioRefRow { id: string; source_kind: 'funding' | 'capacity' | 'schedule' | 'simulation' | 'monte_carlo' | 'portfolio' | 'roadmap'; source_id: string; created_at: string }
interface PmoScenarioRow { id: string; code: string; kind: 'funding' | 'capacity' | 'schedule' | 'combined' | 'monte_carlo'; label: string; status: 'draft' | 'active' | 'archived'; refs: PmoScenarioRefRow[]; created_at: string }
interface PmoPersonRateRow { person_id: string; hourly_rate: number; currency: string; updated_at: string }
interface PmoCostMatchRow { version_id: string; site_id: string; currency: string; planned_cost: number; actual_invoices: number; actual_labour: number | null; labour_hours: number; labour_cost_complete: boolean; actual_cost: number | null; variance: number | null; period_id: string | null }
const PB = () => (C() as ReturnType<typeof C> & { pmoBaseline?: {
  versions: PmoBaselineVersionRow[]; periods: PmoFinancialPeriodRow[]; scenarios: PmoScenarioRow[]; rates: PmoPersonRateRow[]; matches: PmoCostMatchRow[];
} }).pmoBaseline ??= {
  versions: [
    { id: '11111111-1111-4111-8111-111111111111', version: 1, label: 'Baseline Q1 2026', status: 'approved', cut_off_date: '2026-03-01', approved_at: '2026-03-01T09:00:00.000Z', approved_by: 'pm', project_id: null, entries: [{ site_id: '22222222-2222-4222-8222-222222222222', milestone_code: 'MS1', baseline_date: '2026-01-10' }, { site_id: '22222222-2222-4222-8222-222222222222', milestone_code: 'MS2', baseline_date: '2026-02-01' }], costs: [{ site_id: '22222222-2222-4222-8222-222222222222', currency: 'LYD', planned_cost: 100000 }] },
    { id: '33333333-3333-4333-8333-333333333333', version: 2, label: 'Baseline Q2 2026', status: 'draft', cut_off_date: null, approved_at: null, approved_by: null, project_id: null, entries: [{ site_id: '22222222-2222-4222-8222-222222222222', milestone_code: 'MS1', baseline_date: '2026-01-10' }, { site_id: '22222222-2222-4222-8222-222222222222', milestone_code: 'MS2', baseline_date: '2026-02-01' }], costs: [] },
  ],
  periods: [
    { id: '44444444-4444-4444-8444-444444444444', code: '2026Q1', label: 'Q1 2026', start_date: '2026-01-01', end_date: '2026-03-31', currency: 'LYD', status: 'open', created_at: '2026-01-01T00:00:00.000Z' },
  ],
  scenarios: [
    { id: '55555555-5555-4555-8555-555555555555', code: 'q1-combined', kind: 'combined', label: 'Q1 combined scenario', status: 'active', refs: [{ id: '66666666-6666-4666-8666-666666666666', source_kind: 'funding', source_id: 'fund-1', created_at: '2026-01-05T00:00:00.000Z' }, { id: '77777777-7777-4777-8777-777777777777', source_kind: 'simulation', source_id: 'sim-1', created_at: '2026-01-05T00:00:00.000Z' }], created_at: '2026-01-05T00:00:00.000Z' },
  ],
  rates: [
    { person_id: '88888888-8888-4888-8888-888888888888', hourly_rate: 50, currency: 'LYD', updated_at: '2026-01-05T00:00:00.000Z' },
  ],
  matches: [
    { version_id: '11111111-1111-4111-8111-111111111111', site_id: '22222222-2222-4222-8222-222222222222', currency: 'LYD', planned_cost: 100000, actual_invoices: 40000, actual_labour: null, labour_hours: 0, labour_cost_complete: true, actual_cost: 40000, variance: -60000, period_id: '44444444-4444-4444-8444-444444444444' },
  ],
};
const pbCounters = () => {
  const s = PB();
  return {
    versions: { total: s.versions.length, draft: s.versions.filter((v) => v.status === 'draft').length, approved: s.versions.filter((v) => v.status === 'approved').length, superseded: s.versions.filter((v) => v.status === 'superseded').length },
    sites_with_approved_baseline: new Set(s.versions.filter((v) => v.status === 'approved').flatMap((v) => v.entries.map((e) => e.site_id))).size,
    cost_matches: s.matches.length,
    periods: { total: s.periods.length, open: s.periods.filter((p) => p.status === 'open').length, closed: s.periods.filter((p) => p.status === 'closed').length },
    scenarios: { total: s.scenarios.length, draft: s.scenarios.filter((x) => x.status === 'draft').length, active: s.scenarios.filter((x) => x.status === 'active').length, archived: s.scenarios.filter((x) => x.status === 'archived').length },
    scenario_refs: s.scenarios.reduce((n, x) => n + x.refs.length, 0),
    person_rates: s.rates.length,
  };
};
const pbStatus = () => ({
  counters: pbCounters(),
  pmo_baseline_settings: {
    version: 1,
    items: [
      { key: 'pmo_baseline.require_cut_off', value: true, type: 'bool', description: 'A cut-off date is required before approval.' },
      { key: 'pmo_baseline.require_cost_match', value: true, type: 'bool', description: 'Earned value is not valid until an approved baseline and a matching exist.' },
      { key: 'pmo_baseline.default_hourly_rate', value: 0, type: 'int', description: 'Default hourly rate in the person currency; 0 means unset.' },
      { key: 'pmo_baseline.require_approved_weeks', value: true, type: 'bool', description: 'Only approved timesheet weeks feed labour actuals.' },
      { key: 'pmo_baseline.include_unbillable', value: true, type: 'bool', description: 'Unbillable time counts toward labour actuals.' },
    ],
  },
  can_write: true,
});

const savedAiAnswers: { id: string; title: string; question: string; answer: string; sources: { entity: string; id: string; display: string }[]; ai_call_id: string | null; created_at: string }[] = [];
/**
 * PMO bundle J-4 (contracts 0.15.9690-0.15.9699): the PMO-features mock state.
 * The settings document, the live dependency record, and the programmes.
 */
const PF = () => (C() as ReturnType<typeof C> & { pmoFeatures?: {
  settings: {
    version: number; programmes: { enabled: boolean; rollup_enabled: boolean; require_sponsor_on_active: boolean; require_benefits_owner_on_close: boolean }; dependencies: { board_enabled: boolean };
    change_control: { require_ccb_decision: boolean; enforcement_enabled: boolean; plc_change_enabled: boolean; plc_kill_switch: boolean; plc_require_all_impacts: boolean; plc_new_baseline_on_approval: boolean; plc_retain_previous_baseline: boolean; plc_requester_cannot_approve: boolean; plc_mandatory_gate_feasibility: boolean; plc_feasibility_evidence_required: boolean; plc_updated_rationale_required: boolean; plc_stop_blocks_gate: boolean };
    monte_carlo: { enabled: boolean; iterations: number; confidence_pct: number };
    optimization: { enabled: boolean }; capacity: { heatmap_enabled: boolean; forecast_horizon_weeks: number };
    ai: { forecast_enabled: boolean; assistant_enabled: boolean }; stakeholders: { enabled: boolean };
    audit: { packages_enabled: boolean }; roadmap: { enabled: boolean };
    lessons: { mandatory_at_gate: boolean; mandatory_at_closure: boolean; auto_suggest_enabled: boolean };
    benefits: { rollup_enabled: boolean }; comments: { enabled: boolean };
    documents: { controlled_enabled: boolean }; portal: { enabled: boolean };
    updated_at: string | null; updated_by: string | null;
  };
  refs: { key: string; carrier: string; present: boolean; note: string }[];
  programmes: { id: string; portfolio_id: string; code: string; name_en: string; name_ar: string | null; status: string; project_count: number; created_at: string }[];
} }).pmoFeatures ??= {
  settings: {
    version: 0, programmes: { enabled: false, rollup_enabled: false, require_sponsor_on_active: false, require_benefits_owner_on_close: false }, dependencies: { board_enabled: false },
    change_control: { require_ccb_decision: true, enforcement_enabled: false, plc_change_enabled: false, plc_kill_switch: false, plc_require_all_impacts: true, plc_new_baseline_on_approval: true, plc_retain_previous_baseline: true, plc_requester_cannot_approve: true, plc_mandatory_gate_feasibility: true, plc_feasibility_evidence_required: true, plc_updated_rationale_required: true, plc_stop_blocks_gate: true },
    monte_carlo: { enabled: false, iterations: 2000, confidence_pct: 80 },
    optimization: { enabled: false }, capacity: { heatmap_enabled: false, forecast_horizon_weeks: 8 },
    ai: { forecast_enabled: false, assistant_enabled: false }, stakeholders: { enabled: false },
    audit: { packages_enabled: false }, roadmap: { enabled: false },
    lessons: { mandatory_at_gate: false, mandatory_at_closure: false, auto_suggest_enabled: true },
    benefits: { rollup_enabled: false }, comments: { enabled: false },
    documents: { controlled_enabled: false }, portal: { enabled: false },
    updated_at: null, updated_by: null,
  },
  refs: [
    { key: "j1_projects", carrier: "J-1 projects", present: false, note: "The project object lives in bundle J-1; before it merges, programme rollups record unavailable_until_j1." },
    { key: "j1_portfolios", carrier: "J-1 portfolios", present: false, note: "The portfolio object lives in bundle J-1." },
    { key: "j1_benefit_reviews", carrier: "J-1 benefit reviews", present: false, note: "Benefit reviews live in bundle J-1; the benefits rollup aggregates them." },
    { key: "j1_benefit_goal_links", carrier: "J-1 benefit-goal links", present: false, note: "Benefit-to-goal links live in bundle J-1." },
    { key: "dep_links_3722", carrier: "PR #3722 task links", present: false, note: "Typed task links; the dependency vocabulary (FS/SS/FF/SF) reuses it." },
    { key: "schedule_risk_feed", carrier: "PR #3393 per-site Monte Carlo", present: false, note: "The per-site Monte Carlo feed for portfolio-level runs." },
    { key: "capacity_plan_1550", carrier: "PR #1550 person capacity", present: false, note: "The capacity plan that feeds heatmaps and forecasts." },
    { key: "ai_ask_3799", carrier: "PR #3799 AI ask", present: false, note: "The AI ask endpoint the PMO assistant links to." },
    { key: "retention_2928", carrier: "PR #2928 retention", present: false, note: "The audit-log archive that retention packages cite." },
    { key: "what_if_1933", carrier: "PR #1933 what-if", present: false, note: "What-if scenarios that portfolio scenarios link to." },
    { key: "benefits_register_3864", carrier: "PR #3864 benefits register", present: false, note: "The benefits register the rollup reads." },
    { key: "bundle_j2", carrier: "Bundle J-2", present: false, note: "Audit and gates, built in parallel." },
    { key: "bundle_j3", carrier: "Bundle J-3", present: false, note: "Baselines and actuals (H-08), built in parallel." }
  ],
  programmes: [],
};


// API performance measurement (9612): settings, per-route percentiles and one open N+1 alert.
const apiPerfState = {
  settings: {
    enabled: true, sample_rate_percent: 10, retention_days: 30, flush_interval_seconds: 15,
    max_buffer_samples: 5000, config_refresh_seconds: 30, budget_mode: 'warn', budget_max_queries: 50,
    budget_max_db_ms: 1000, budget_max_total_ms: 3000, nplus1_enabled: true, nplus1_threshold: 8,
    alerts_enabled: true, alert_window_minutes: 15, alert_min_occurrences: 3, alert_channels: ['in_app'],
    regression_enabled: true, regression_recent_minutes: 60, regression_baseline_hours: 24,
    regression_min_samples: 30, regression_ratio_percent: 150, regression_min_delta_ms: 100,
    regression_cooldown_minutes: 240, excluded_routes: ['/health', '/settings/api-perf'],
    can_edit: true, badge_en: 'On', badge_ar: 'مفعّل',
  } as Record<string, unknown>,
  alerts: [{
    id: '00000000-0000-4000-8000-000000000961', created_at: '2026-12-13T20:00:00.000Z', kind: 'nplus1',
    method: 'GET', route: '/sites', fingerprint: 'site.findMany', occurrences: 5, window_minutes: 15,
    notified: true, status: 'open',
  }],
};
const apiPerfView = () => ({
  settings: apiPerfState.settings, window_hours: 24,
  routes: [{ method: 'GET', route: '/sites', samples: 120, p50_ms: 80, p95_ms: 240, p99_ms: 400,
    db_p95_ms: 150, app_p95_ms: 90, avg_queries: 6.5, max_queries: 21, nplus1_requests: 3, budget_breaches: 1 }],
  alerts: apiPerfState.alerts,
});
/** PMO bundle J-5 (contracts 0.15.9960-0.15.9965): the sales-readiness mock state (one on-prem installation). */
interface SalesReadinessRun { id: string; kind: 'upgrade' | 'rollback'; from_version: string; to_version: string; status: 'ok' | 'failed' | 'rolled_back'; backup_ref: string | null; reason: string; recorded_at: string; recorded_by: string | null }
interface SalesReadinessStep { step: 'domain' | 'branding' | 'identity' | 'mfa' | 'license' | 'backup'; status: 'pending' | 'done' | 'skipped'; choice: string | null; detail: string | null; updated_at: string; updated_by: string | null }
interface SalesReadinessBackupRow { id: string; kind: 'full' | 'incremental'; location: string; size_bytes: number | null; checksum: string | null; status: 'ok' | 'failed' | 'running'; started_at: string; finished_at: string | null; recorded_at: string; recorded_by: string | null }
interface SalesReadinessRestoreRow { id: string; backup_id: string; kind: 'drill' | 'restore'; status: 'requested' | 'ok' | 'failed'; requested_at: string; finished_at: string | null; note: string | null; requested_by: string | null }
interface SalesReadinessSlaHours { critical: number; high: number; medium: number; low: number }
interface SalesReadinessSlaPlan { plan: 'standard' | 'premium'; response_hours: SalesReadinessSlaHours; resolution_hours: SalesReadinessSlaHours; business_hours: string; channels: string[] }
interface SalesReadinessCaseRow { id: string; title: string; severity: 'critical' | 'high' | 'medium' | 'low'; status: 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed'; description: string | null; response_due_at: string; resolution_due_at: string; opened_at: string; opened_by: string | null; resolved_at: string | null; breached: boolean }
const SR = () => (C() as ReturnType<typeof C> & { salesReadiness?: {
  installed_version: string; runs: SalesReadinessRun[];
  license: { activated: boolean; status: string; issued_to: string | null; expires_at: string | null; activated_at: string | null; fingerprint_prefix: string | null; expiry_reminder_days: number };
  steps: SalesReadinessStep[]; completed_at: string | null;
  backups: SalesReadinessBackupRow[]; drills: SalesReadinessRestoreRow[]; restores: SalesReadinessRestoreRow[];
  exports: { id: string; since: string; until: string; format: 'json' | 'csv'; first_id: number; last_id: number; row_count: number; sha256: string; exported_at: string; exported_by: string | null }[];
  seals: { id: string; sealed_from: string; sealed_to: string; first_id: number; last_id: number; row_count: number; sha256: string; sealed_at: string; sealed_by: string | null }[];
  sla_default: 'standard' | 'premium'; sla: SalesReadinessSlaPlan[]; cases: SalesReadinessCaseRow[];
} }).salesReadiness ??= {
  installed_version: '0.15.9965', runs: [],
  license: { activated: false, status: 'not_activated', issued_to: null, expires_at: null, activated_at: null, fingerprint_prefix: null, expiry_reminder_days: 30 },
  steps: (['domain', 'branding', 'identity', 'mfa', 'license', 'backup'] as const).map((s) => ({ step: s, status: 'pending' as const, choice: null, detail: null, updated_at: '2026-12-11T00:00:00.000Z', updated_by: null })),
  completed_at: null, backups: [], drills: [], restores: [], exports: [], seals: [],
  sla_default: 'standard',
  sla: [
    { plan: 'standard', response_hours: { critical: 4, high: 8, medium: 24, low: 72 }, resolution_hours: { critical: 24, high: 72, medium: 120, low: 240 }, business_hours: 'Sun-Thu 08:00-17:00', channels: ['in_app', 'email'] },
    { plan: 'premium', response_hours: { critical: 1, high: 2, medium: 8, low: 24 }, resolution_hours: { critical: 8, high: 24, medium: 72, low: 120 }, business_hours: 'Sun-Sat 08:00-20:00', channels: ['in_app', 'email', 'phone'] },
  ],
  cases: [],
};
const srStatus = () => {
  const s = SR();
  const lastOk = [...s.backups].reverse().find((b) => b.status === 'ok');
  const lastRun = s.runs[s.runs.length - 1];
  return {
    installation: { installed_version: s.installed_version, installed_at: '2026-12-11T00:00:00.000Z', runs: s.runs.length,
      last_run: lastRun ? { kind: lastRun.kind, from_version: lastRun.from_version, to_version: lastRun.to_version, status: lastRun.status, backup_ref: lastRun.backup_ref, recorded_at: lastRun.recorded_at } : null,
      upgrade_script: 'tools/install/update.sh', rollback_script: 'tools/install/rollback.sh', pre_update_backup_script: 'tools/install/backup.sh' },
    license: s.license,
    setup: { steps: s.steps.map(({ updated_by: _u, ...rest }) => rest), completed_at: s.completed_at,
      required_done: (['domain', 'branding', 'identity', 'mfa'] as const).every((st) => s.steps.find((x) => x.step === st)?.status === 'done'),
      required_steps: ['domain', 'branding', 'identity', 'mfa'], consumed_settings: {}, project_limit: null },
    backups: { last_success: lastOk ? { at: lastOk.finished_at ?? lastOk.recorded_at, mode: lastOk.kind, type: lastOk.kind } : null,
      runs: s.backups.length, restores: s.restores.length, drills: s.drills.length, retention_days: 365, require_before_restore: true },
    audit: { exports: s.exports.length, seals: s.seals.length, last_seal_at: s.seals[s.seals.length - 1]?.sealed_at ?? null },
    support: { default_plan: s.sla_default, open_cases: s.cases.filter((c) => c.status !== 'closed' && c.status !== 'resolved').length,
      breached_cases: s.cases.filter((c) => c.breached).length },
    sales_settings: { version: 1, items: [] },
  };
};

/** DIRECT-ACT-48: the PMO export settings with the PDF engine activation, kept like the API door. */
let pmoExportState = { default_format: 'pdf', pdf_orientation: 'portrait', site_row_cap: 1500, bulk_max_sites: 50, include_cover: true, notify_on_done: false, pdf_engine_enabled: true, pdf_chromium_path: null as string | null, pdf_no_sandbox: false, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null, version: 1, can_edit: true };
const pmoExportView = () => ({ ...pmoExportState });

export const settingsHandlers = [
  // Engine package H (9930-9934): settings screen status and registries, off by default.
  http.get(`${B}/engines/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ search: { settings: { enabled: false }, corpora: 0, entries: 0 }, scoring: { settings: { enabled: false }, profiles: 0, history: 0 }, contract: { settings: { enabled: false }, schemas: 0 }, labels: { settings: { enabled: false }, labels: 0, missing_arabic: 0 }, attachments: { settings: { enabled: false }, profiles: 0, attachments: 0 }, can_write: isAdmin() }); }),
  http.get(`${B}/engines/search/corpora`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/engines/scoring/profiles`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/engines/contracts/schemas`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/engines/labels`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [], missing_arabic: 0 }); }),
  http.get(`${B}/engines/attachments/profiles`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/settings/api-perf`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(apiPerfView()); }),
  http.put(`${B}/settings/api-perf`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const settings = { ...b }; delete settings.reason;
    Object.assign(apiPerfState.settings, settings);
    return HttpResponse.json(apiPerfState.settings);
  }),
  http.post(`${B}/settings/api-perf/alerts/:id/ack`, async ({ params, request }) => {
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const a = apiPerfState.alerts.find((x) => x.id === params.id);
    if (a) a.status = 'acknowledged';
    return HttpResponse.json(apiPerfView());
  }),
  http.get(`${B}/settings/coverage`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(coverageView()); }),
  http.post(`${B}/settings/coverage/backend-doors`, async ({ request }) => {
    const b = await body<{ door?: string; kind?: string; ui_route?: string; label_en?: string; label_ar?: string; reason?: string }>(request);
    if (!b.door?.trim() || !b.label_en?.trim() || !b.label_ar?.trim() || !['api', 'sql', 'job'].includes(b.kind ?? '')) return fields({ path: '/door', code: 'required' });
    const row = { door: b.door.trim(), kind: b.kind!, ui_route: b.ui_route?.trim() || null, label_en: b.label_en.trim(), label_ar: b.label_ar.trim() };
    const i = coverageDoors.findIndex((d) => d.door === row.door);
    if (i >= 0) coverageDoors[i] = row; else coverageDoors.push(row);
    return HttpResponse.json({ backend: coverageView().backend });
  }),
  http.get(`${B}/import-header-aliases`, ({ request }) => {
    const g = guard(); if (g) return g;
    const reg = new URL(request.url).searchParams.get('register');
    return HttpResponse.json({ items: headerAliases.filter((x) => !reg || x.register === reg), can_edit: isAdmin() });
  }),
  http.put(`${B}/import-header-aliases`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ register?: string; template_header?: string; alias?: string; is_active?: boolean; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!(b.alias ?? '').trim() || !(b.register ?? '').trim() || !(b.template_header ?? '').trim()) return fields({ path: '/alias', code: 'required' });
    const row = { register: b.register!.trim(), template_header: b.template_header!.trim(), alias: b.alias!.trim().toLowerCase(), label: b.alias!.trim(), is_active: b.is_active ?? true };
    const i = headerAliases.findIndex((x) => x.register === row.register && x.alias === row.alias);
    if (i >= 0) headerAliases[i] = row; else headerAliases.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/settings/comment-threads`, () => { const g = guard(); if (g) return g; const j = { ...threadCfg, can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/comment-threads`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; notify_parent_author?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'notify_parent_author', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.notify_parent_author !== 'boolean') errs.push({ path: '/notify_parent_author', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, threadCfg.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (threadCfg.enabled === b.enabled && threadCfg.notify_parent_author === b.notify_parent_author) return problem(409, 'invalid_transition', 'These are already the comment thread settings in force.');
    const v = viewer()!;
    Object.assign(threadCfg, { enabled: b.enabled as boolean, notify_parent_author: b.notify_parent_author as boolean, version: threadCfg.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = { ...threadCfg, can_edit: isAdmin() };
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ 0.15.731: personal API tokens
  http.get(`${B}/settings/api-tokens`, () => { const g = needAdmin(); if (g) return g; const j = tokView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/api-tokens`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; max_days?: unknown; max_per_user?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'max_days', 'max_per_user', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.max_days !== 'number' || !Number.isInteger(b.max_days) || b.max_days < 1 || b.max_days > 365) errs.push({ path: '/max_days', code: 'invalid' });
    if (typeof b.max_per_user !== 'number' || !Number.isInteger(b.max_per_user) || b.max_per_user < 1 || b.max_per_user > 50) errs.push({ path: '/max_per_user', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, tokCfg.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    Object.assign(tokCfg, { enabled: b.enabled, max_days: b.max_days, max_per_user: b.max_per_user, version: tokCfg.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = tokView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/me/api-tokens`, ({ request }) => {
    const g = guard(); if (g) return g;
    const all = new URL(request.url).searchParams.get('all') === '1';
    if (all && !isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const me = uid(viewer()?.employee_id ?? '9999');
    return HttpResponse.json({ enabled: tokCfg.enabled, max_days: tokCfg.max_days, scopes: TOKEN_SCOPES, items: [...tokRows].reverse().filter((k) => all || k.owner_id === me).map(tokDto) });
  }),
  http.post(`${B}/me/api-tokens`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ name?: unknown; scopes?: unknown; days?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['name', 'scopes', 'days', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) errs.push({ path: '/name', code: 'invalid' });
    if (!Array.isArray(b.scopes) || b.scopes.length === 0 || !b.scopes.every((x) => TOKEN_SCOPES.includes(x as string))) errs.push({ path: '/scopes', code: 'not_allowed' });
    if (typeof b.days !== 'number' || !Number.isInteger(b.days) || b.days < 1 || b.days > tokCfg.max_days) errs.push({ path: '/days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    if (!tokCfg.enabled) return problem(409, 'invalid_transition', 'API tokens are switched off.');
    const me = uid(viewer()?.employee_id ?? '9999');
    if (tokRows.filter((k) => k.owner_id === me && !k.revoked_at && new Date(k.expires_at) > new Date()).length >= tokCfg.max_per_user) return problem(409, 'invalid_transition', 'The limit of active tokens is reached.');
    const now = new Date();
    const secret = `pmt_mock${now.getTime()}Xq9`;
    const row: TokRow = { id: `tk-${tokRows.length + 1}-${now.getTime()}`, owner_id: me, name: (b.name as string).trim(), prefix: secret.slice(0, 8), scopes: b.scopes as string[],
      expires_at: new Date(now.getTime() + (b.days as number) * 86_400_000).toISOString(), created_at: now.toISOString(), last_used_at: null, revoked_at: null, revoke_reason: null };
    tokRows.push(row);
    return HttpResponse.json({ token: tokDto(row), secret }, { status: 201 });
  }),
  http.post(`${B}/me/api-tokens/:id/revoke`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const me = uid(viewer()?.employee_id ?? '9999');
    const r = tokRows.find((x) => x.id === params.id && (x.owner_id === me || isAdmin()));
    if (!r) return problem(404, 'not_found', 'No such token');
    if (r.revoked_at) return problem(409, 'invalid_transition', 'The token is already ended.');
    r.revoked_at = new Date().toISOString(); r.revoke_reason = (b.reason ?? '').trim();
    return HttpResponse.json(tokDto(r));
  }),
  // ------------------------------------------------------------------ migration 1701: the BI feed
  http.get(`${B}/settings/bi-feed`, () => { const g = needAdmin(); if (g) return g; const j = biView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/bi-feed`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; row_cap?: unknown; daily_calls?: unknown; owner_ids?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'row_cap', 'daily_calls', 'owner_ids', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.row_cap !== 'number' || !Number.isInteger(b.row_cap) || b.row_cap < 100 || b.row_cap > 5000) errs.push({ path: '/row_cap', code: 'invalid' });
    if (typeof b.daily_calls !== 'number' || !Number.isInteger(b.daily_calls) || b.daily_calls < 0 || b.daily_calls > 100000) errs.push({ path: '/daily_calls', code: 'invalid' });
    if (!Array.isArray(b.owner_ids) || b.owner_ids.length > 20 || !b.owner_ids.every((x) => typeof x === 'string')) errs.push({ path: '/owner_ids', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, BI().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    Object.assign(BI(), { enabled: b.enabled, row_cap: b.row_cap, daily_calls: b.daily_calls, owner_ids: b.owner_ids, version: BI().version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name } });
    const j = biView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/bi/datasets`, () => {
    const g = guard(); if (g) return g;
    if (!BI().enabled) return problem(409, 'invalid_transition', 'The BI feed is switched off (Settings > Data > BI feed).');
    const me = uid(viewer()?.employee_id ?? '9999');
    if (!BI().owner_ids.includes(me)) return problem(403, 'action_forbidden', 'This account is not an owner of the BI feed.');
    return HttpResponse.json({ datasets: BI_DATASETS, row_cap: BI().row_cap, daily_budget: BI().daily_calls, daily_used: 0 });
  }),
  http.get(`${B}/settings/masked-fields`, () => { const g = needAdmin(); if (g) return g; const j = maskView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/masked-fields`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ fields?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['fields', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const fs = Array.isArray(b.fields) ? (b.fields as MaskedField[]) : [];
    if (!Array.isArray(b.fields) || fs.length > 200) errs.push({ path: '/fields', code: 'invalid' });
    fs.forEach((f, i) => {
      if (typeof f?.field !== 'string' || !/^[a-z][a-z0-9_]{0,59}$/.test(f.field)) errs.push({ path: `/fields/${i}/field`, code: 'invalid' });
      if (!['ai', 'feed', 'both'].includes(f?.scope)) errs.push({ path: `/fields/${i}/scope`, code: 'invalid' });
    });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MASK().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (JSON.stringify(MASK().fields) === JSON.stringify(fs)) return problem(409, 'invalid_transition', 'This is already the masking list in force.');
    const v = viewer()!;
    Object.assign(MASK(), { fields: fs.map((f) => ({ field: f.field, scope: f.scope, note_en: f.note_en ?? '', note_ar: f.note_ar ?? '' })), version: MASK().version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name } });
    const j = maskView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/recycle-bin`, () => { const g = guard(); if (g) return g; return HttpResponse.json(BIN, tag(BIN.version)); }),
  http.get(`${B}/recycle-bin/documents`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ retention_days: BIN.retention_days, items: [{ id: '00000000-0000-4000-8000-0000000000d1', slot_id: '00000000-0000-4000-8000-0000000000d2', original_name: 'site-survey-v2.pdf', version: 2, size_bytes: 120400, site_id: '00000000-0000-4000-8000-0000000000d3', site_code: 'TR101', doc_type_code: 'A1', doc_type_name_en: 'Site survey', doc_type_name_ar: 'مسح الموقع', withdrawn_at: '2026-11-28T10:00:00.000Z', withdrawn_by: null, withdrawn_by_name: 'Demo user', restorable_until: '2027-02-26T10:00:00.000Z' }] }); }),
  http.get(`${B}/recycle-bin/sites`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ retention_days: BIN.retention_days, items: [{ id: '00000000-0000-4000-8000-0000000000e1', site_code: 'TR199', name: 'Tripoli Port duplicate (synthetic)', name_ar: null, kept_site_id: '00000000-0000-4000-8000-0000000000e2', kept_site_code: 'TR101', kept_name: 'Tripoli Port (synthetic)', kept_name_ar: null, merged_at: '2026-11-29T10:00:00.000Z', merged_by: null, merged_by_name: 'Demo user' }] }); }),
  http.post(`${B}/recycle-bin/documents/:id/restore`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { reason?: string }; if ((b.reason ?? '').trim().length < 3) return HttpResponse.json({ code: 'validation_failed', errors: [{ path: '/reason', code: 'required' }] }, { status: 422 }); return HttpResponse.json({ slot_status: 'uploaded', file_id: '00000000-0000-4000-8000-0000000000d1' }); }),
  http.put(`${B}/recycle-bin/retention`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { retention_days: number }; BIN.retention_days = b.retention_days; BIN.version += 1; return HttpResponse.json({ retention_days: BIN.retention_days, version: BIN.version }, tag(BIN.version)); }),
  http.post(`${B}/recycle-bin/:id/restore`, ({ params }) => { const g = guard(); if (g) return g; const i = BIN.items.findIndex((x) => x.id === params.id); if (i < 0) return HttpResponse.json({ code: 'not_found' }, { status: 404 }); const [r] = BIN.items.splice(i, 1); return HttpResponse.json({ id: r!.id, register_key: r!.register_key, state: 'entry', version: r!.version + 1 }); }),
  http.get(`${B}/matrix/levels`, () => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Forbidden');
    return HttpResponse.json({
      fixed_levels: 2,
      levels: [{ level: 1, kind: 'entry', label_en: 'Data Entry', label_ar: 'إدخال البيانات' }, { level: 2, kind: 'approve', label_en: 'Data Reviewer and Approver', label_ar: 'مراجع ومعتمد البيانات' }],
      tasks: { kind: 'task', label_en: 'Workflow tasks', label_ar: 'مهام سير العمل', rows: 12, entry: { any_one: 6, all_members: 0 }, approve: { any_one: 5, all_members: 1 } },
      registers: [{ register_key: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات', enabled: true, entry: { any_one: 1, all_members: 0 }, approve: { any_one: 0, all_members: 1 } }],
    });
  }),
  http.get(`${B}/matrix/simulate`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const kind = u.searchParams.get('kind') === 'register' ? 'register' : 'task'; const code = u.searchParams.get('code') ?? '';
    const person = (n: string, via: string | string[]) => ({ user_id: '00000000-0000-4000-8000-0000000000a1', name: n, email: `${n.toLowerCase().replace(/ /g, '.')}@example.test`, via });
    return HttpResponse.json({ site: { id: u.searchParams.get('site_id'), site_code: 'S-1', name: 'Demo', region_id: 1 }, kind, code, name_en: code, name_ar: null, module: 'sites',
      levels: [
        { level_code: 'L1', source: 'region', task_specific: true, rule: 'any_one', holders: [person('Sara Ali', 'role: Field engineer')], fallback: [] },
        { level_code: 'L2', source: 'default', task_specific: false, rule: null, holders: [], fallback: [person('Admin One', 'system_admin')] },
      ] });
  }),
  http.get(`${B}/matrix/coverage`, () => { const g = guard(); if (g) return g; return HttpResponse.json(MATRIX_COVERAGE); }),
  // ------------------------------------------------------------------ preventive-maintenance schedules (contract 0.15.161)
  http.get(`${B}/settings/pm-schedules`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmView(), tag(pmState.version)); }),
  http.put(`${B}/settings/pm-schedules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { schedules: MockPm[] };
    pmState = { ...pmState, version: pmState.version + 1, schedules: b.schedules.map((x) => ({ ...x, last_generated_at: pmState.schedules.find((o) => o.id === x.id)?.last_generated_at, last_record_id: pmState.schedules.find((o) => o.id === x.id)?.last_record_id })), updated_at: new Date().toISOString() };
    return HttpResponse.json(pmView(), tag(pmState.version));
  }),
  http.post(`${B}/pm-schedules/:id/generate`, ({ params }) => {
    const g = guard(); if (g) return g;
    const x = pmState.schedules.find((o) => o.id === params.id);
    if (!x) return problem(404, 'not_found', 'Schedule not found');
    const today = tripoliToday();
    if (x.active === false || x.next_due > today) return problem(409, 'invalid_transition', 'This schedule is not due.');
    let d = new Date(`${x.next_due}T00:00:00Z`);
    while (d.toISOString().slice(0, 10) <= today) { if (x.unit === 'week') d = new Date(d.getTime() + 7 * x.every * 86400000); else d.setUTCMonth(d.getUTCMonth() + x.every); }
    x.next_due = d.toISOString().slice(0, 10); x.last_generated_at = new Date().toISOString(); x.last_record_id = crypto.randomUUID();
    pmState = { ...pmState, version: pmState.version + 1 };
    return HttpResponse.json({ record_id: x.last_record_id, register_key: x.register_key, next_due: x.next_due }, { status: 201 });
  }),
  // ------------------------------------------------------------------ dashboard settings (F20, contract 0.15.24)
  // ------------------------------------------------------------------ 0.15.367: the target policy (manual override of the typed dashboard targets, off by default)
  http.get(`${B}/settings/dashboard-target-policy`, () => { const g = guard(); if (g) return g; const j = targetPolicyView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/dashboard-target-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ manual_override?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['manual_override', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.manual_override !== 'boolean') errs.push({ path: '/manual_override', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, targetPolicy.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (targetPolicy.manual_override === b.manual_override) return problem(409, 'invalid_transition', 'This is already the target policy.');
    const v = viewer()!;
    Object.assign(targetPolicy, { manual_override: b.manual_override as boolean, version: targetPolicy.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = targetPolicyView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/dashboard/flow`, () => { const g = guard(); if (g) return g; const j = flowConfig(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/dashboard/flow`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await request.json() as { enabled: boolean; weeks: number; task_series: boolean; reason: string };
    const cur = flowConfig();
    if (request.headers.get('if-match') !== `"${cur.version}"`) return problem(412, 'precondition_failed', 'The configuration changed');
    if (typeof b.enabled !== 'boolean' || typeof b.task_series !== 'boolean' || !Number.isInteger(b.weeks) || b.weeks < 2 || b.weeks > 26 || !b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Invalid Flow configuration');
    Object.assign(cur, { enabled: b.enabled, weeks: b.weeks, task_series: b.task_series, version: cur.version + 1 });
    return HttpResponse.json(cur, tag(cur.version));
  }),
  http.get(`${B}/settings/dashboard`, () => { const g = guard(); if (g) return g; return HttpResponse.json(dashView(), tag(dashState.version)); }),
  http.put(`${B}/settings/dashboard`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { targets: typeof dashState.targets; thresholds: typeof dashState.thresholds; tabs: typeof dashState.tabs };
    dashState = { ...dashState, version: dashState.version + 1, targets: b.targets, thresholds: b.thresholds, tabs: b.tabs, updated_at: new Date().toISOString() };
    return HttpResponse.json(dashView(), tag(dashState.version));
  }),
  // ------------------------------------------------------------------ link types and record links (FR-2, contract 0.15.922)
  http.get(`${B}/link-types`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: linkTypes }); }),
  http.patch(`${B}/settings/link-types/:code`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const cur = linkTypes.find((k) => k.code === params.code);
    if (!cur) return problem(404, 'not_found', 'Unknown link type');
    const p = ver(request, cur.version); if (p) return p;
    const b = (await request.json()) as { reason?: string; name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.name_en !== undefined && b.name_en.trim().length < 2) errs.push({ path: '/name_en', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const next = { ...cur, name_en: b.name_en?.trim() ?? cur.name_en, name_ar: b.name_ar === undefined ? cur.name_ar : (b.name_ar?.trim() || null), is_active: b.is_active ?? cur.is_active, sort_order: b.sort_order ?? cur.sort_order, version: cur.version + 1 };
    linkTypes = linkTypes.map((k) => (k.code === cur.code ? next : k));
    return HttpResponse.json(next, tag(next.version));
  }),
  http.get(`${B}/record-links`, ({ request }) => { const g = guard(); if (g) return g; const u = new URL(request.url); return HttpResponse.json({ kind: u.searchParams.get('kind') ?? '', id: u.searchParams.get('id') ?? '', items: [], hidden: 0 }); }),
  // ------------------------------------------------------------------ file sources and record files (FR-4, contract 0.15.923)
  http.get(`${B}/file-sources`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: fileSources }); }),
  http.patch(`${B}/settings/file-sources/:source`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const cur = fileSources.find((k) => k.source === params.source);
    if (!cur) return problem(404, 'not_found', 'Unknown file source');
    const p = ver(request, cur.version); if (p) return p;
    const b = (await request.json()) as { reason?: string; name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.name_en !== undefined && b.name_en.trim().length < 2) errs.push({ path: '/name_en', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const next = { ...cur, name_en: b.name_en?.trim() ?? cur.name_en, name_ar: b.name_ar === undefined ? cur.name_ar : (b.name_ar?.trim() || null), is_active: b.is_active ?? cur.is_active, sort_order: b.sort_order ?? cur.sort_order, version: cur.version + 1 };
    fileSources = fileSources.map((k) => (k.source === cur.source ? next : k));
    return HttpResponse.json(next, tag(next.version));
  }),
  http.get(`${B}/files`, ({ request }) => { const g = guard(); if (g) return g; const u = new URL(request.url); return HttpResponse.json({ kind: u.searchParams.get('kind') ?? '', id: u.searchParams.get('id') ?? '', items: [], hidden: 0 }); }),
  // ------------------------------------------------------------------ entity kinds (FR-1, contract 0.15.921)
  http.get(`${B}/entity-kinds`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: entityKinds }); }),
  http.patch(`${B}/settings/entity-kinds/:kind`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const cur = entityKinds.find((k) => k.kind === params.kind);
    if (!cur) return problem(404, 'not_found', 'Unknown entity kind');
    const p = ver(request, cur.version); if (p) return p;
    const b = (await request.json()) as { reason?: string; name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.name_en !== undefined && b.name_en.trim().length < 2) errs.push({ path: '/name_en', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const next = { ...cur, name_en: b.name_en?.trim() ?? cur.name_en, name_ar: b.name_ar === undefined ? cur.name_ar : (b.name_ar?.trim() || null), is_active: b.is_active ?? cur.is_active, sort_order: b.sort_order ?? cur.sort_order, version: cur.version + 1 };
    entityKinds = entityKinds.map((k) => (k.kind === cur.kind ? next : k));
    return HttpResponse.json(next, tag(next.version));
  }),
  http.get(`${B}/settings/dashboard/custom-widgets`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...cwState }, tag(cwState.version)); }),
  http.put(`${B}/settings/dashboard/custom-widgets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, cwState.version); if (p) return p;
    const b = (await request.json()) as { items?: CwItem[]; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!Array.isArray(b.items) || b.items.length > 30) errs.push({ path: '/items', code: 'invalid' });
    (b.items ?? []).forEach((w, i) => { if (!/^custom_[0-9]{1,6}$/.test(w.code) || !w.name_en?.trim()) errs.push({ path: `/items/${i}`, code: 'invalid' }); });
    if (errs.length) return fields(...errs);
    cwState = { ...cwState, version: cwState.version + 1, items: b.items!, updated_at: new Date().toISOString() };
    return HttpResponse.json({ ...cwState }, tag(cwState.version));
  }),
  // ------------------------------------------------------------------ weekly snapshot day (contract 0.15.430, settings review gap 3)
  http.get(`${B}/settings/dashboard/snapshot-schedule`, () => { const g = guard(); if (g) return g; return HttpResponse.json(snapView(), tag(snapState.version)); }),
  http.put(`${B}/settings/dashboard/snapshot-schedule`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, snapState.version); if (p) return p;
    const b = (await request.json()) as { weekday?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!Number.isInteger(b.weekday) || b.weekday! < 0 || b.weekday! > 6) errs.push({ path: '/weekday', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    snapState = { ...snapState, version: snapState.version + 1, weekday: b.weekday!, updated_at: new Date().toISOString() };
    return HttpResponse.json(snapView(), tag(snapState.version));
  }),
  // ------------------------------------------------------------------ CW and TE tab activities (contract 0.15.1220)
  http.get(`${B}/settings/dashboard/tab-activities`, () => { const g = guard(); if (g) return g; return HttpResponse.json(tabView(), tag(tabState.version)); }),
  http.put(`${B}/settings/dashboard/tab-activities`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, tabState.version); if (p) return p;
    const b = (await request.json()) as { cw?: string[]; te?: string[]; reason?: string };
    const ok = (a?: string[]) => Array.isArray(a) && a.length >= 1 && a.length <= 30 && new Set(a).size === a.length && a.every((c) => /^[A-Z][0-9]{1,3}$/.test(c));
    const errs: { path: string; code: string }[] = [];
    if (!ok(b.cw)) errs.push({ path: '/cw', code: 'invalid' });
    if (!ok(b.te)) errs.push({ path: '/te', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    tabState = { ...tabState, version: tabState.version + 1, cw: b.cw!, te: b.te!, updated_at: new Date().toISOString() };
    return HttpResponse.json(tabView(), tag(tabState.version));
  }),
  // ------------------------------------------------------------------ site-complexity weighting switch (contract 0.15.4682)
  http.get(`${B}/settings/dashboard/site-complexity-weighting`, () => { const g = guard(); if (g) return g; return HttpResponse.json(cxView(), tag(cxState.version)); }),
  http.put(`${B}/settings/dashboard/site-complexity-weighting`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, cxState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; min_coefficient?: number; max_coefficient?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.min_coefficient !== undefined && !(b.min_coefficient >= 0.05 && b.min_coefficient <= 1)) errs.push({ path: '/min_coefficient', code: 'out_of_range' });
    if (b.max_coefficient !== undefined && !(b.max_coefficient >= 1 && b.max_coefficient <= 20)) errs.push({ path: '/max_coefficient', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    cxState = { ...cxState, version: cxState.version + 1, enabled: b.enabled!, min_coefficient: b.min_coefficient ?? cxState.min_coefficient, max_coefficient: b.max_coefficient ?? cxState.max_coefficient, updated_at: new Date().toISOString() };
    return HttpResponse.json(cxView(), tag(cxState.version));
  }),
  // ------------------------------------------------------------------ progress figure colours (contract 0.15.432, settings review gap 5)
  // ------------------------------------------------------------------ inbound integrations (contract 0.15.4084, gap 12): off by default
  http.get(`${B}/settings/integrations/inbound`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(inView()); }),
  http.post(`${B}/settings/integrations/inbound/sources`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown> & { code?: string; label?: string; register_key?: string; reason?: string };
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(b.code ?? '')) return fields({ path: '/code', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    inState = { sources: [...inState.sources, { id: `e0000000-0000-4000-8000-00000000000${inState.sources.length + 1}`, code: b.code!, label: b.label ?? '', register_key: b.register_key ?? '', record_type: null, site_id: null, field_map: (b.field_map as { from: string; to: string }[]) ?? [], enabled: false, dry_run: true, daily_cap: 200, rate_per_min: 60, ip_allowlist: [], pull_url: null, pull_interval_min: 60, pull_last_at: null, pull_token: false, archived: false, mode: 'create_draft', match_field: null, pending_proposals: 0, rev: 1, keys: [], today: { accepted: 0, dry_run: 0, rejected: 0, retry: 0 } }] };
    return HttpResponse.json(inView());
  }),
  http.put(`${B}/settings/integrations/inbound/sources/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    inState = { sources: inState.sources.map((x) => (x.id === params.id ? { ...x, enabled: b.enabled === true, dry_run: b.dry_run !== false, label: (b.label as string) ?? x.label, rev: x.rev + 1 } : x)) };
    return HttpResponse.json(inView());
  }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/archive`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    inState = { sources: inState.sources.map((x) => (x.id === params.id ? { ...x, archived: true } : x)) };
    return HttpResponse.json(inView());
  }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/keys`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const keyId = `ik_${String(inState.sources.reduce((n, x) => n + x.keys.length, 1)).padStart(16, '0')}`;
    inState = { sources: inState.sources.map((x) => (x.id === params.id ? { ...x, keys: [...x.keys, { key_id: keyId, status: 'active' as const, created_at: new Date().toISOString(), expires_at: null, last_used_at: null }] } : x)) };
    return HttpResponse.json({ key_id: keyId, secret: 'demo-secret-shown-once', overview: inView() });
  }),
  http.post(`${B}/settings/integrations/inbound/keys/:keyId/revoke`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    inState = { sources: inState.sources.map((x) => ({ ...x, keys: x.keys.map((k) => (k.key_id === params.keyId ? { ...k, status: 'revoked' as const } : k)) })) };
    return HttpResponse.json(inView());
  }),
  http.put(`${B}/settings/integrations/inbound/sources/:id/pull`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { pull_url?: string | null; pull_interval_min?: number; pull_token?: string | null; clear_token?: boolean; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.pull_url !== null && b.pull_url !== undefined && !/^https:\/\//.test(b.pull_url)) return fields({ path: '/pull_url', code: 'invalid' });
    inState = { sources: inState.sources.map((x) => (x.id === params.id ? { ...x, pull_url: b.pull_url ?? null, pull_interval_min: b.pull_interval_min ?? x.pull_interval_min, pull_token: b.clear_token ? false : b.pull_token ? true : x.pull_token, rev: x.rev + 1 } : x)) };
    return HttpResponse.json(inView());
  }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/mode`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { mode?: string; match_field?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.mode === 'propose_change' && !b.match_field) return fields({ path: '/match_field', code: 'invalid' });
    inState = { sources: inState.sources.map((x) => (x.id === params.id ? { ...x, mode: b.mode === 'propose_change' ? 'propose_change' as const : 'create_draft' as const, match_field: b.mode === 'propose_change' ? b.match_field ?? null : null } : x)) };
    return HttpResponse.json(inView());
  }),
  http.get(`${B}/settings/integrations/inbound/sources/:id/proposals`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/settings/integrations/inbound/proposals/:id/decide`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ status: 'declined' }); }),
  http.get(`${B}/settings/integrations/inbound/sources/:id/files`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/settings/integrations/inbound/files/:id/discard`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ status: 'discarded' }); }),
  http.post(`${B}/settings/integrations/inbound/files/:id/attach`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ status: 'attached' }); }),
  http.get(`${B}/settings/integrations/inbound/sources/:id/requests`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/preview`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { body?: Record<string, unknown> };
    return HttpResponse.json({ mapped: b.body ?? {}, errors: [], register_key: 'issues' });
  }),
  // ------------------------------------------------------------------ outbound notifications (contract 0.15.475, D8): off by default
  http.get(`${B}/settings/integrations/outbound`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(obView(), tag(obState.version)); }),
  http.put(`${B}/settings/integrations/outbound/enabled`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, obState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    obState = { ...obState, version: obState.version + 1, enabled: b.enabled };
    return HttpResponse.json(obView(), tag(obState.version));
  }),
  http.post(`${B}/settings/integrations/outbound/destinations`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { kind?: string; label?: string; target?: string; secret?: string; events?: string[]; registers?: string[]; active?: boolean; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.kind === 'webhook' && !(b.target ?? '').startsWith('https://')) errs.push({ path: '/target', code: 'invalid' });
    if (b.kind === 'webhook' && (b.secret ?? '').length < 16) errs.push({ path: '/secret', code: 'required' });
    if (b.kind === 'chat' && !/^https:\/\/(hooks\.slack\.com|[^/]+\.webhook\.office\.com|[^/]+\.logic\.azure\.com)\//.test(b.target ?? '')) errs.push({ path: '/target', code: 'invalid' });
    if (b.kind === 'chat' && (b.events ?? []).some((e) => e !== 'approval_due' && e !== 'sla_escalation')) errs.push({ path: '/events', code: 'invalid' });
    if (!(b.events ?? []).length) errs.push({ path: '/events', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    obState = { ...obState, destinations: [...obState.destinations, { id: `d0000000-0000-4000-8000-00000000000${obState.destinations.length + 1}`, kind: b.kind as ObDest['kind'], label: b.label ?? '', target: b.kind === 'chat' ? `https://${new URL(b.target ?? 'https://x').hostname}/\u2026` : (b.target ?? ''), has_secret: b.kind === 'webhook' || b.kind === 'chat', events: b.events ?? [], registers: b.registers ?? [], active: b.active !== false, archived_at: null, updated_at: new Date().toISOString(), queued: 0, dead: 0 }] };
    return HttpResponse.json(obView());
  }),
  http.put(`${B}/settings/integrations/outbound/destinations/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { label?: string; target?: string; events?: string[]; registers?: string[]; active?: boolean; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    obState = { ...obState, destinations: obState.destinations.map((d) => (d.id === params.id ? { ...d, registers: b.registers ?? d.registers, label: b.label ?? d.label, target: b.target ?? d.target, events: b.events ?? d.events, active: b.active ?? d.active } : d)) };
    return HttpResponse.json(obView());
  }),
  http.post(`${B}/settings/integrations/outbound/destinations/:id/archive`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    obState = { ...obState, destinations: obState.destinations.map((d) => (d.id === params.id ? { ...d, active: false, archived_at: new Date().toISOString() } : d)) };
    return HttpResponse.json(obView());
  }),
  http.get(`${B}/settings/integrations/outbound/channels`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(chView()); }),
  http.post(`${B}/settings/integrations/outbound/channels/custom`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; secret?: string; definition?: Record<string, unknown> & { key?: string; sender?: string; templates?: Record<string, string>; max_attempts?: number; backoff_minutes?: number[]; auth?: string } };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const def = b.definition ?? {};
    if (!/^custom_[a-z][a-z0-9_]{1,39}$/.test(def.key ?? '') || chState.some((c) => c.channel === def.key)) return fields({ path: '/key', code: 'invalid' });
    if (def.auth !== 'none' && !b.secret) return fields({ path: '/secret', code: 'required' });
    chState = [...chState, { channel: def.key!, enabled: false, provider: 'custom', definition: def, sender: def.sender ?? '', has_key: !!b.secret, to_recipient: false, templates: def.templates ?? {}, max_attempts: def.max_attempts ?? 3, backoff_minutes: def.backoff_minutes ?? [1, 5, 30], version: 1, updated_at: new Date().toISOString(), queued: 0, held: 0, sent_24h: 0, dead_24h: 0, last_error: null }];
    return HttpResponse.json(chView());
  }),
  http.put(`${B}/settings/integrations/outbound/channels/:key`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { enabled?: boolean; sender?: string; secret?: string; clear_key?: boolean; to_recipient?: boolean; templates?: Record<string, string>; max_attempts?: number; backoff_minutes?: number[]; reason?: string };
    const cur = chState.find((c) => c.channel === params.key);
    if (!cur) return problem(404, 'not_found', 'No such channel');
    const errs: { path: string; code: string }[] = [];
    const hasKey = b.clear_key ? false : cur.has_key || !!b.secret;
    if (b.enabled && cur.channel !== 'mock' && (cur.definition as { auth?: string } | undefined)?.auth !== 'none' && !hasKey) errs.push({ path: '/secret', code: 'required' });
    if (b.enabled && (cur.channel === 'whatsapp' || cur.channel === 'sms') && !(b.sender ?? '').trim()) errs.push({ path: '/sender', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    chState = chState.map((c) => (c.channel === params.key ? { ...c, enabled: !!b.enabled, sender: (b.sender ?? '').trim(), has_key: hasKey, to_recipient: typeof b.to_recipient === "boolean" ? b.to_recipient : c.to_recipient, templates: b.templates ?? {}, max_attempts: b.max_attempts ?? c.max_attempts, backoff_minutes: b.backoff_minutes ?? c.backoff_minutes, version: c.version + 1 } : c));
    return HttpResponse.json(chView());
  }),
  http.post(`${B}/settings/integrations/outbound/destinations/:id/test`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const d = obState.destinations.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'No such destination');
    const ch = chState.find((c) => c.channel === d.kind);
    if (!obState.enabled || (ch && !ch.enabled)) return fields({ path: '/channel', code: 'off' });
    return HttpResponse.json({ delivery_id: 'e0000000-0000-4000-8000-000000000001' });
  }),
  http.post(`${B}/settings/integrations/outbound/deliveries/:id/requeue`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    return HttpResponse.json({ id: params.id, status: 'queued' });
  }),
  http.get(`${B}/settings/integrations/outbound/deliveries`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  // ------------------------------------------------------------------ curve source (contract 0.15.1190)
  http.get(`${B}/settings/dashboard/curve-source`, () => { const g = guard(); if (g) return g; return HttpResponse.json(csView(), tag(csState.version)); }),
  http.put(`${B}/settings/dashboard/curve-source`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, csState.version); if (p) return p;
    const b = (await request.json()) as { source?: string; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.source !== 'snapshots' && b.source !== 'tasks' && b.source !== 'tasks_reports') errs.push({ path: '/source', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    csState = { ...csState, version: csState.version + 1, source: b.source!, updated_at: new Date().toISOString() };
    return HttpResponse.json(csView(), tag(csState.version));
  }),
  http.get(`${B}/dashboard/progress-curve`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ source: csState.source, reports_applied: false, points: csState.source === 'snapshots' ? [] : [{ date: '2026-11-15', progress_pct: 10, planned_pct: 12 }, { date: '2026-11-22', progress_pct: 14, planned_pct: 18 }, { date: '2026-11-29', progress_pct: 19, planned_pct: 24 }] }); }),
  // ------------------------------------------------------------------ forecast method (contract 0.15.474, phase 5)
  http.get(`${B}/settings/dashboard/forecast-method`, () => { const g = guard(); if (g) return g; return HttpResponse.json(fmView(), tag(fmState.version)); }),
  http.put(`${B}/settings/dashboard/forecast-method`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, fmState.version); if (p) return p;
    const b = (await request.json()) as { method?: string; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.method !== 'mean' && b.method !== 'linear') errs.push({ path: '/method', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    fmState = { ...fmState, version: fmState.version + 1, method: b.method!, updated_at: new Date().toISOString() };
    return HttpResponse.json(fmView(), tag(fmState.version));
  }),
  http.get(`${B}/settings/rag-thresholds`, () => { const g = guard(); if (g) return g; return HttpResponse.json(rag2View(), tag(rag2State.version)); }),
  http.put(`${B}/settings/rag-thresholds`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, rag2State.version); if (p) return p;
    const b = (await request.json()) as { items?: Record<string, { enabled?: unknown; green?: unknown; amber?: unknown }>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    const saved: typeof rag2State.saved = { ...rag2State.saved };
    for (const [k, it] of Object.entries(b.items ?? {})) {
      const c = RAG2_CAT.find((x) => x.code === k);
      if (!c) { errs.push({ path: `/items/${k}`, code: 'unknown_key' }); continue; }
      if (!it || typeof it.enabled !== 'boolean' || typeof it.green !== 'number' || typeof it.amber !== 'number') { errs.push({ path: `/items/${k}`, code: 'invalid' }); continue; }
      if (it.green < c.min || it.green > c.max || it.amber < c.min || it.amber > c.max) errs.push({ path: `/items/${k}`, code: 'invalid' });
      else if (c.direction === 'lower' ? it.green > it.amber : it.green < it.amber) errs.push({ path: `/items/${k}`, code: 'invalid_order' });
      else saved[k] = { enabled: it.enabled, green: it.green, amber: it.amber };
    }
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    rag2State = { version: rag2State.version + 1, saved, updated_at: new Date().toISOString() };
    return HttpResponse.json(rag2View(), tag(rag2State.version));
  }),
  http.get(`${B}/settings/dashboard/progress-rag`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ragView(), tag(ragState.version)); }),
  http.put(`${B}/settings/dashboard/progress-rag`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, ragState.version); if (p) return p;
    const b = (await request.json()) as { items?: Record<string, { enabled?: unknown; green?: unknown; amber?: unknown }>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    const saved: typeof ragState.saved = {};
    for (const c of RAG_CAT) {
      const it = b.items?.[c.code];
      if (!it || typeof it.enabled !== 'boolean' || typeof it.green !== 'number' || typeof it.amber !== 'number') { errs.push({ path: `/items/${c.code}`, code: 'required' }); continue; }
      if (it.green < c.min || it.green > c.max || it.amber < c.min || it.amber > c.max) errs.push({ path: `/items/${c.code}`, code: 'invalid' });
      else if (it.green < it.amber) errs.push({ path: `/items/${c.code}`, code: 'invalid_order' });
      else saved[c.code] = { enabled: it.enabled, green: it.green, amber: it.amber };
    }
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    ragState = { version: ragState.version + 1, saved, updated_at: new Date().toISOString() };
    return HttpResponse.json(ragView(), tag(ragState.version));
  }),
  // ------------------------------------------------------------------ portfolio rollup (PMO-01, reusing #1938/#1945/#2488/#3488/#3096)
  http.get(`${B}/settings/dashboard/portfolio`, () => { const g = guard(); if (g) return g; return HttpResponse.json(portfolioSettingsView(), tag(portfolioState.version)); }),
  http.put(`${B}/settings/dashboard/portfolio`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, portfolioState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    portfolioState = { ...portfolioState, version: portfolioState.version + 1, enabled: b.enabled!, updated_at: new Date().toISOString() };
    return HttpResponse.json(portfolioSettingsView(), tag(portfolioState.version));
  }),
  http.get(`${B}/settings/dashboard/portfolio-exceptions`, () => { const g = guard(); if (g) return g; return HttpResponse.json(exceptionSettingsView(), tag(exceptionState.version)); }),
  http.put(`${B}/settings/dashboard/portfolio-exceptions`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, exceptionState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    const num = (k: string, lo: number, hi: number) => { if (typeof b[k] !== 'number' || (b[k] as number) < lo || (b[k] as number) > hi) errs.push({ path: `/${k}`, code: 'invalid' }); };
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    num('spi_threshold', 0.5, 1); num('lag_pp_threshold', 0, 100); num('site_lag_pp_threshold', 0, 100);
    num('decision_window_days', 1, 90); num('max_items', 1, 50); num('freshness_warn_days', 0, 90); num('perf_p95_budget_ms', 50, 5000);
    if (b.ordering !== 'severity' && b.ordering !== 'next_date' && b.ordering !== 'lag') errs.push({ path: '/ordering', code: 'invalid' });
    if (typeof b.include_regions !== 'boolean') errs.push({ path: '/include_regions', code: 'required' });
    if (typeof b.include_unassigned !== 'boolean') errs.push({ path: '/include_unassigned', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    exceptionState = { ...exceptionState, enabled: b.enabled as boolean, spi_threshold: b.spi_threshold as number, lag_pp_threshold: b.lag_pp_threshold as number, site_lag_pp_threshold: b.site_lag_pp_threshold as number, decision_window_days: b.decision_window_days as number, max_items: b.max_items as number, ordering: b.ordering as typeof exceptionState.ordering, include_regions: b.include_regions as boolean, include_unassigned: b.include_unassigned as boolean, freshness_warn_days: b.freshness_warn_days as number, perf_p95_budget_ms: b.perf_p95_budget_ms as number, version: exceptionState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(exceptionSettingsView(), tag(exceptionState.version));
  }),
  http.get(`${B}/settings/dashboard/portfolio-insight`, () => { const g = guard(); if (g) return g; return HttpResponse.json(insightView(), tag(insightState.version)); }),
  http.put(`${B}/settings/dashboard/portfolio-insight`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, insightState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/enabled', code: 'required' });
    const settings = { ...b }; delete settings.reason;
    insightState = { settings: { ...insightState.settings, ...settings } as typeof insightState.settings, version: insightState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(insightView(), tag(insightState.version));
  }),
  http.get(`${B}/portfolio/insight`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ settings: insightState.settings, stakeholder_engagements: [{ code: 'STK-1', title_en: 'Ministry', title_ar: 'الوزارة' }], benchmark_metrics: [{ code: 'BM-1', title_en: 'SPI', title_ar: null }], telecom_capabilities: [{ code: 'CAP-1', title_en: 'Radio access', title_ar: null }], site_coverage_profiles: [{ code: 'COV-1', title_en: 'Tripoli 4G', title_ar: null }], lesson_project_links: [{ code: 'LES-1', title_en: 'Early permits', title_ar: null }] }); }),
  http.get(`${B}/portfolio/insight/stakeholder-engagement`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ overdue_actions: 1, by_sentiment: { supportive: 1 }, quadrants: { manage_closely: 1, keep_satisfied: 0, keep_informed: 0, monitor: 0 } }); }),
  http.get(`${B}/portfolio/insight/benchmark`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ metric_code: 'spi', period: '2026-12', median: 0.9, best: 1, higher_is_better: true, rows: [] }); }),
  http.get(`${B}/portfolio/insight/capability-map`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ target_maturity: 3, domains: [{ domain: 'radio_access', capabilities: 1, avg_maturity: 2, avg_target: 3, below_target: 1 }] }); }),
  http.get(`${B}/portfolio/insight/contractor-360`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ contractors: [{ party_id: 'party-1', name: 'North Build', score: 86.7, issues_open: 1, snags_overdue: 0, contracts_active: 1 }] }); }),
  http.get(`${B}/portfolio/insight/coverage-layer`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ layer: [{ site_code: 'BG105', name: 'Tripoli', name_ar: null, technology: '4G', status: 'on_air', radius_km: 5 }] }); }),
  http.get(`${B}/portfolio/insight/lessons`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ project_ref: 'north', lessons: [] }); }),
  http.post(`${B}/portfolio/insight/:kind`, async ({ request }) => { const g = needAdmin() ?? insightGate(); if (g) return g; const b = (await request.json()) as { code?: string; title_en?: string; reason?: string }; if (!b.code || !b.title_en || (b.reason ?? '').trim().length < 3) return fields({ path: '/code', code: 'required' }); return HttpResponse.json({ id: 'insight-1', version: 1 }); }),
  http.get(`${B}/portfolio/rollup`, () => { const g = guard(); if (g) return g; if (!portfolioState.enabled) return problem(404, 'not_found', 'The portfolio rollup is off.'); return HttpResponse.json(PMO_ROLLUP); }),
  http.get(`${B}/project-portfolios/rollup`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PMO_PORTFOLIOS_ROLLUP); }),
  // ------------------------------------------------------------------ Multi Project (contract 0.15.7226)
  http.get(`${B}/projects`, () => { const g = guard(); if (g) return g; return HttpResponse.json(mpDirectory()); }),
  http.put(`${B}/projects/default`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { code?: string };
    if (!mpProjects.some((p) => p.code === b.code)) return fields({ path: '/code', code: 'invalid' });
    multiProject = { ...multiProject, default_project_code: b.code as string };
    return HttpResponse.json(mpDirectory());
  }),
  http.get(`${B}/settings/multi-project`, () => { const g = guard(); if (g) return g; return HttpResponse.json(mpView(), tag(multiProject.version)); }),
  http.put(`${B}/settings/multi-project`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, multiProject.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown>;
    const errs: { path: string; code: string }[] = [];
    for (const k of ['enabled', 'picker_after_login', 'switcher_visible', 'allow_cross_project_links', 'portfolio_readonly']) if (typeof b[k] !== 'boolean') errs.push({ path: `/${k}`, code: 'required' });
    if (typeof b.default_project_code !== 'string' || !mpProjects.some((x) => x.code === b.default_project_code)) errs.push({ path: '/default_project_code', code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    multiProject = {
      enabled: b.enabled as boolean, picker_after_login: b.picker_after_login as boolean, switcher_visible: b.switcher_visible as boolean,
      default_project_code: b.default_project_code as string, allow_cross_project_links: b.allow_cross_project_links as boolean,
      portfolio_readonly: b.portfolio_readonly as boolean, isolation: typeof b.isolation === 'boolean' ? b.isolation : multiProject.isolation, version: multiProject.version + 1, updated_at: new Date().toISOString(),
    };
    return HttpResponse.json(mpView(), tag(multiProject.version));
  }),
  // ------------------------------------------------------------------ change log of the dashboard and goals settings (contract 0.15.433, settings review gap 6)
  http.get(`${B}/settings/change-log`, ({ request }) => {
    const g = guard(); if (g) return g;
    const scope = new URL(request.url).searchParams.get('scope');
    if (scope !== 'dashboard' && scope !== 'goals') return fields({ path: '/scope', code: 'invalid' });
    return HttpResponse.json({
      scope,
      items: [{ id: 2, at: '2026-11-27T10:00:00Z', action: scope === 'goals' ? 'goals_update' : 'dashboard_settings_update', setting: scope === 'goals' ? 'dashboard.goals' : 'dashboard.settings',
        reason: 'Quarterly review', actor: { id: '00000000-0000-0000-0000-000000000001', display_name: 'Admin', employee_id: '0001' }, changes: [{ field: 'target', before: 10, after: 12 }] }],
    });
  }),
  // ------------------------------------------------------------------ forecast window (contract 0.15.431, settings review gap 4)
  http.get(`${B}/settings/dashboard/forecast-window`, () => { const g = guard(); if (g) return g; return HttpResponse.json(fcView(), tag(fcState.version)); }),
  http.put(`${B}/settings/dashboard/forecast-window`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, fcState.version); if (p) return p;
    const b = (await request.json()) as { weeks?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!Number.isInteger(b.weeks) || b.weeks! < 2 || b.weeks! > 12) errs.push({ path: '/weeks', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    fcState = { ...fcState, version: fcState.version + 1, weeks: b.weeks!, updated_at: new Date().toISOString() };
    return HttpResponse.json(fcView(), tag(fcState.version));
  }),
  // ------------------------------------------------------------------ default warranty months (contract 0.15.1366, GR-4)
  http.get(`${B}/settings/warranty-default-months`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...wdmState }, tag(wdmState.version)); }),
  http.put(`${B}/settings/warranty-default-months`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, wdmState.version); if (p) return p;
    const b = (await request.json()) as { rows?: WdmRow[]; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const seen = new Set<string>();
    (b.rows ?? []).forEach((r, i) => {
      if (!Number.isInteger(r.months) || r.months < 1 || r.months > 240) errs.push({ path: `/rows/${i}/months`, code: 'invalid' });
      if (!r.contractor && !r.scope) errs.push({ path: `/rows/${i}`, code: 'invalid' });
      const k = `${r.contractor ?? ''}|${r.scope ?? ''}`;
      if (seen.has(k)) errs.push({ path: `/rows/${i}`, code: 'duplicate' });
      seen.add(k);
    });
    if (!Array.isArray(b.rows) || b.rows.length > 200) errs.push({ path: '/rows', code: 'invalid' });
    if (errs.length) return fields(...errs);
    wdmState = { ...wdmState, version: wdmState.version + 1, rows: b.rows!, updated_at: new Date().toISOString() };
    return HttpResponse.json({ ...wdmState }, tag(wdmState.version));
  }),
  // ------------------------------------------------------------------ weather overlay (contract 0.15.2770, N-136)
  http.get(`${B}/settings/weather`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ...wxState }, tag(wxState.version)); }),
  http.put(`${B}/settings/weather`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, wxState.version); if (p) return p;
    const b = (await request.json()) as Partial<WxCfg> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'invalid' });
    if (b.provider !== 'open_meteo' && b.provider !== 'met_no') errs.push({ path: '/provider', code: 'invalid' });
    const range: Record<string, [number, number]> = { days: [1, 7], refresh_minutes: [60, 1440], rain_mm: [1, 500], wind_kmh: [10, 300], heat_c: [20, 60] };
    for (const [k, [lo, hi]] of Object.entries(range)) { const v = (b as Record<string, unknown>)[k]; if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) errs.push({ path: `/${k}`, code: 'invalid' }); }
    if (errs.length) return fields(...errs);
    wxState = { ...wxState, enabled: b.enabled!, provider: b.provider!, days: b.days!, refresh_minutes: b.refresh_minutes!, rain_mm: b.rain_mm!, wind_kmh: b.wind_kmh!, heat_c: b.heat_c!, version: wxState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json({ ...wxState }, tag(wxState.version));
  }),
  http.get(`${B}/weather/forecast`, () => {
    const g = guard(); if (g) return g;
    const head = { enabled: wxState.enabled, provider: wxState.provider, days: wxState.days, thresholds: { rain_mm: wxState.rain_mm, wind_kmh: wxState.wind_kmh, heat_c: wxState.heat_c } };
    if (!wxState.enabled) return HttpResponse.json({ ...head, sites: [] });
    const sites = Array.from({ length: SITE_COUNT }, (_, i) => ({ i, m: mapItem(i) })).filter((x) => x.m.overall_status !== 'cancelled' && x.m.has_coordinates)
      .map((x) => ({ site_id: x.m.id, provider: wxState.provider, fetched_at: new Date().toISOString(), days: wxDays(x.i) }));
    return HttpResponse.json({ ...head, sites });
  }),
  http.get(`${B}/warranty-dlp/default-months`, ({ request }) => {
    const g = guard(); if (g) return g;
    const c = new URL(request.url).searchParams.get('contractor');
    const hit = c ? wdmState.rows.find((r) => r.contractor === c && !r.scope) : undefined;
    return HttpResponse.json(hit ? { months: hit.months, source: 'contractor' } : { months: null, source: null });
  }),
  // ------------------------------------------------------------------ health index bands (contract 0.15.435, settings review gap 8)
  http.get(`${B}/settings/dashboard/site-health-weights`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...shwState }, tag(shwState.version)); }),
  http.put(`${B}/settings/dashboard/site-health-weights`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, shwState.version); if (p) return p;
    const b = (await request.json()) as Record<string, number | string>;
    const errs: { path: string; code: string }[] = [];
    for (const k of ['tasks', 'docs', 'snags', 'delay']) if (!Number.isInteger(b[k]) || (b[k] as number) < 0 || (b[k] as number) > 100) errs.push({ path: `/${k}`, code: 'invalid' });
    if (!errs.length && ['tasks', 'docs', 'snags', 'delay'].every((k) => b[k] === 0)) errs.push({ path: '/tasks', code: 'all_zero' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    shwState = { ...shwState, version: shwState.version + 1, tasks: b.tasks as number, docs: b.docs as number, snags: b.snags as number, delay: b.delay as number, updated_at: new Date().toISOString() };
    return HttpResponse.json({ ...shwState }, tag(shwState.version));
  }),
  http.get(`${B}/settings/dashboard/health-bands`, () => { const g = guard(); if (g) return g; return HttpResponse.json(bandsView(), tag(bandsState.version)); }),
  http.put(`${B}/settings/dashboard/health-bands`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, bandsState.version); if (p) return p;
    const b = (await request.json()) as { green?: number; amber?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!Number.isInteger(b.green) || b.green! < 1 || b.green! > 100) errs.push({ path: '/green', code: 'invalid' });
    if (!Number.isInteger(b.amber) || b.amber! < 0 || b.amber! > 99) errs.push({ path: '/amber', code: 'invalid' });
    if (!errs.length && b.green! <= b.amber!) errs.push({ path: '/green', code: 'invalid_order' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    bandsState = { ...bandsState, version: bandsState.version + 1, green: b.green!, amber: b.amber!, updated_at: new Date().toISOString() };
    return HttpResponse.json(bandsView(), tag(bandsState.version));
  }),
  // ------------------------------------------------------------------ goals (contract 0.15.160)
  http.get(`${B}/settings/goals`, () => { const g = guard(); if (g) return g; return HttpResponse.json(goalsView(), tag(goalsState.version)); }),
  http.put(`${B}/settings/goals`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { goals: MockGoal[] };
    goalsState = { ...goalsState, version: goalsState.version + 1, goals: b.goals, updated_at: new Date().toISOString() };
    return HttpResponse.json(goalsView(), tag(goalsState.version));
  }),
  http.get(`${B}/goals/progress`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ goals: goalsProgress() }); }),
  // ------------------------------------------------------------------ calendar
  http.get(`${B}/settings/holidays`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, year = u.get('year'), tent = u.get('tentative');
    const items = C().holidays.filter((h) => (!year || h.date.startsWith(year)) && (tent === null || h.tentative === (tent === 'true'))).sort((a, b) => a.date.localeCompare(b.date));
    return HttpResponse.json({ items, summary: summary() });
  }),
  http.get(`${B}/settings/calendars`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [{ id: uid('1001'), code: 'LY', name: 'Libya', weekend_days: C().weekend.days, is_default: true, holidays: C().holidays.map((h) => ({ date: h.date, name: h.name_en })), holiday_table_empty: false }] }); }),
  http.post(`${B}/settings/holidays`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ date?: string; name_en?: string; kind?: string; tentative?: boolean; name_ar?: string; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')) errs.push({ path: '/date', code: 'required' });
    if ((b.name_en ?? '').trim().length < 2) errs.push({ path: '/name_en', code: 'min_length' });
    if (b.kind !== 'national' && b.kind !== 'religious') errs.push({ path: '/kind', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (C().holidays.some((h) => h.date === b.date)) return problem(409, 'duplicate', 'A holiday exists on this date', { errors: [{ path: '/date', code: 'duplicate' }] });
    const h = { id: crypto.randomUUID(), calendar_code: 'LY', date: b.date!, name_en: b.name_en!.trim(), name_ar: b.name_ar ?? null, kind: b.kind as 'national', tentative: !!b.tentative, confirmed_at: null, confirmed_by: null, version: 1 } as Holiday;
    C().holidays.push(h); save();
    return HttpResponse.json({ holiday: h, affected_open_tasks: 12, recalculation_job_id: null }, { status: 201 });
  }),
  http.post(`${B}/settings/holidays/import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const form = await request.formData().catch(() => null);
    if (String(form?.get('reason') ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const f = form?.get('file'); // checked by size, not name: jsdom files lose their name through undici
    if (!f || typeof f === 'string' || !f.size) return problem(422, 'template_rejected', 'Not an approved template', { reason: 'tpl_missing' } as never);
    const rows = (await f.text()).split(/\r?\n/).slice(1).map((l) => l.split(',')).filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c[0]) && !C().holidays.some((h) => h.date === c[0]));
    rows.forEach((c, i) => C().holidays.push({ id: crypto.randomUUID(), calendar_code: 'LY', date: c[0], name_en: c[1] ?? `Imported ${i}`, name_ar: c[2] ?? null, kind: c[3] === 'religious' ? 'religious' : 'national', tentative: c[4] === 'yes', confirmed_at: null, confirmed_by: null, version: 1 } as Holiday));
    save();
    return HttpResponse.json({ id: crypto.randomUUID(), template_id: 'TPL-HOLIDAYS', template_version: 1, status: 'applied', counts: { create: rows.length, update: 0, unchanged: 0, error: 0 }, affected_open_tasks: 12, version: 1 }, { status: 202 });
  }),
  http.patch(`${B}/settings/holidays/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const h = C().holidays.find((x) => x.id === params.id); if (!h) return problem(404, 'not_found', 'Holiday not found');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, h.version); if (p) return p;
    const { reason, ...patch } = await body<Partial<Holiday> & { reason?: string }>(request);
    const r = reasonErr(reason); if (r) return r;
    if (patch.name_en !== undefined && patch.name_en.trim().length < 2) return fields({ path: '/name_en', code: 'min_length' });
    if (patch.date && C().holidays.some((x) => x.id !== h.id && x.date === patch.date)) return problem(409, 'duplicate', 'A holiday exists on this date', { errors: [{ path: '/date', code: 'duplicate' }] });
    Object.assign(h, patch, { version: h.version + 1 }); save();
    return changed(h);
  }),
  http.delete(`${B}/settings/holidays/:id`, ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const h = C().holidays.find((x) => x.id === params.id); if (!h) return problem(404, 'not_found', 'Holiday not found');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    if (!stepUpValid()) return stepUp();
    const r = reasonErr(new URL(request.url).searchParams.get('reason') ?? ''); if (r) return r;
    const p = ver(request, h.version); if (p) return p;
    C().holidays = C().holidays.filter((x) => x.id !== h.id); save();
    return changed(h);
  }),
  http.post(`${B}/settings/holidays/:id/confirm`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const h = C().holidays.find((x) => x.id === params.id); if (!h) return problem(404, 'not_found', 'Holiday not found');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, h.version); if (p) return p;
    const b = await body<{ date?: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!h.tentative) return problem(409, 'invalid_transition', 'Already confirmed');
    Object.assign(h, { tentative: false, date: b.date ?? h.date, confirmed_at: new Date().toISOString(), confirmed_by: me(), version: h.version + 1 }); save();
    return changed(h);
  }),
  // 0.14.2 (Q440): confirm or withdraw the official calendar
  // 0.15.849 (B-025): days before a tentative holiday that the daily job reminds the System Admins
  http.get(`${B}/settings/calendar/reminder-days`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ reminder_days: reminderDays }); }),
  http.put(`${B}/settings/calendar/reminder-days`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reminder_days?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['reminder_days', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (!Number.isInteger(b.reminder_days) || (b.reminder_days as number) < 1 || (b.reminder_days as number) > 90) errs.push({ path: '/reminder_days', code: 'out_of_range' });
    if (errs.length) return fields(...errs);
    reminderDays = b.reminder_days as number;
    return HttpResponse.json({ reminder_days: reminderDays });
  }),
  // 0.15.3150 (ENG-28): the switch of the shared calendar engine
  http.get(`${B}/settings/calendar/engine`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...calEngine, can_edit: true }, tag(calEngine.version)); }),
  http.put(`${B}/settings/calendar/engine`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, calEngine.version); if (p) return p;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (errs.length) return fields(...errs);
    calEngine.enabled = b.enabled as boolean; calEngine.version += 1;
    return HttpResponse.json({ ...calEngine, can_edit: true }, tag(calEngine.version));
  }),
  http.get(`${B}/settings/calendar-confirmation`, () => { const g = guard(); if (g) return g; const j = confirmation(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/calendar-confirmation`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, CC().version); if (p) return p;
    const b = await body<{ confirmed?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['confirmed', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.confirmed !== 'boolean') errs.push({ path: '/confirmed', code: 'required' });
    if (errs.length) return fields(...errs);
    if (CC().confirmed === b.confirmed) return problem(409, 'invalid_transition', b.confirmed ? 'The official calendar is already confirmed.' : 'The official calendar is not confirmed.');
    if (b.confirmed) {
      const bl = confirmation().blockers;
      if (bl.length) return fields(...bl.map((x) => ({ path: '/confirmed', code: x.code })));
    }
    Object.assign(CC(), { confirmed: b.confirmed as boolean, at: b.confirmed ? new Date().toISOString() : null, by: b.confirmed ? viewer()!.employee_id! : null, version: CC().version + 1 }); save();
    const j = confirmation();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.put(`${B}/settings/weekend-days`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ weekend_days?: number[]; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const d = b.weekend_days ?? [];
    if (!d.length || d.length > 6 || new Set(d).size !== d.length || d.some((x) => !int(x, 0, 6))) return fields({ path: '/weekend_days', code: 'invalid' });
    C().weekend = { days: [...d].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)), version: C().weekend.version + 1 }; save();
    return HttpResponse.json({ calendar_code: 'LY', weekend_days: C().weekend.days, affected_open_tasks: 12, version: C().weekend.version });
  }),

  // ------------------------------------------------------------------ 0.14.6: the background threshold of batches (Settings, Imports)
  http.get(`${B}/settings/imports`, () => { const g = guard(); if (g) return g; const j = importsView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/imports`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, IM().version); if (p) return p;
    const b = await body<{ async_rows?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['async_rows', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.async_rows !== 'number' || !Number.isInteger(b.async_rows) || b.async_rows < 10 || b.async_rows > 500) errs.push({ path: '/async_rows', code: 'out_of_range' });
    if (errs.length) return fields(...errs);
    if (IM().async_rows === b.async_rows) return problem(409, 'invalid_transition', `The threshold is already ${String(b.async_rows)} rows.`);
    Object.assign(IM(), { async_rows: b.async_rows as number, version: IM().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const j = importsView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.206: who sees the restricted financial summary of the dashboard
  http.get(`${B}/settings/dashboard-finance-readers`, () => { const g = guard(); if (g) return g; const j = financeReadersView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/dashboard-finance-readers`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; role_codes?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'role_codes', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const codes = Array.isArray(b.role_codes) ? (b.role_codes as unknown[]).map(String) : null;
    if (!codes) errs.push({ path: '/role_codes', code: 'required' });
    else if (codes.some((c) => !FIN_ROLES.some((r) => r.code === c))) errs.push({ path: '/role_codes', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, finReaders.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const next = [...new Set(codes!)].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (finReaders.enabled === b.enabled && JSON.stringify(finReaders.role_codes) === JSON.stringify(next)) return problem(409, 'invalid_transition', 'These are already the readers of the financial summary.');
    const v = viewer()!;
    Object.assign(finReaders, { enabled: b.enabled as boolean, role_codes: next, version: finReaders.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = financeReadersView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.345 (0432): duplicate rows in one file (Settings, Imports)
  http.get(`${B}/settings/duplicate-rows`, () => { const g = guard(); if (g) return g; return HttpResponse.json(dupRowsView(), tag(DR.version)); }),
  http.put(`${B}/settings/duplicate-rows`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, DR.version); if (p) return p;
    const b = await body<{ default?: string; registers?: Record<string, string>; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.default !== 'first' && b.default !== 'last') errs.push({ path: '/default', code: 'invalid' });
    Object.entries(b.registers ?? {}).forEach(([k, v]) => { if (v !== 'first' && v !== 'last') errs.push({ path: `/registers/${k}`, code: 'invalid' }); });
    if (errs.length) return fields(...errs);
    if (DR.default === b.default && JSON.stringify(DR.registers) === JSON.stringify(b.registers ?? {})) return problem(409, 'invalid_transition', 'These values are already set.');
    Object.assign(DR, { default: b.default as 'first' | 'last', registers: (b.registers ?? {}) as Record<string, 'first' | 'last'>, version: DR.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(dupRowsView(), tag(DR.version));
  }),

  // ------------------------------------------------------------------ 0.15.322: the upload policy of the imports (D49 part 3)
  http.get(`${B}/settings/imports/upload-policy`, () => { const g = guard(); if (g) return g; const j = policyView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/imports/upload-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, policyView().version); if (p) return p;
    const b = await body<{ policy?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['policy', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (b.policy !== 'enforce' && b.policy !== 'accept_incomplete') errs.push({ path: '/policy', code: 'invalid' });
    if (errs.length) return fields(...errs);
    if (policyView().policy === b.policy) return problem(409, 'invalid_transition', `The upload policy is already ${String(b.policy)}.`);
    Object.assign(IM(), { upload_policy: b.policy as 'enforce' | 'accept_incomplete', policy_version: (IM().policy_version ?? 1) + 1, policy_updated_at: new Date().toISOString(), policy_updated_by: viewer()!.employee_id! }); save();
    const j = policyView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.931 (0931, DI-2): the thresholds of the match engine and a test of written names
  http.get(`${B}/settings/imports/excel-security`, () => { const g = guard(); if (g) return g; const j = excelSecView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/imports/excel-security`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, EXCEL_SEC.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const value = { ...b }; delete value.reason;
    Object.assign(EXCEL_SEC, value, { version: EXCEL_SEC.version + 1, updated_at: new Date().toISOString() });
    const j = excelSecView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/imports/match`, () => { const g = guard(); if (g) return g; return HttpResponse.json(matchView(), tag(MATCH.version)); }),
  http.put(`${B}/settings/imports/match`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MATCH.version); if (p) return p;
    const b = await body<{ auto?: number; review?: number; gap?: number; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!Number.isInteger(b.auto) || b.auto! < 50 || b.auto! > 100) errs.push({ path: '/auto', code: 'invalid' });
    if (!Number.isInteger(b.review) || b.review! < 10 || b.review! > (b.auto ?? 100)) errs.push({ path: '/review', code: 'invalid' });
    if (!Number.isInteger(b.gap) || b.gap! < 0 || b.gap! > 50) errs.push({ path: '/gap', code: 'invalid' });
    if (errs.length) return fields(...errs);
    Object.assign(MATCH, { auto: b.auto!, review: b.review!, gap: b.gap!, version: MATCH.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(matchView(), tag(MATCH.version));
  }),
  http.get(`${B}/settings/contractor-merge/preview`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url);
    const keep = u.searchParams.get('keep') ?? '', duplicate = u.searchParams.get('duplicate') ?? '';
    const conflicts = keep.toLowerCase() === duplicate.toLowerCase() ? [{ code: 'same_contractor' }] : [];
    return HttpResponse.json({ ok: conflicts.length === 0, keep: { id: '00000000-0000-4000-8000-0000000000c1', name: keep, type: 'cw_contractor' }, duplicate: { id: '00000000-0000-4000-8000-0000000000c2', name: duplicate, type: 'cw_contractor' },
      moves: [{ table: 'external_teams', column: 'party_id', rows: 2 }, { table: 'task_instances', column: 'party_id', rows: 5 }], aliases: 1, conflicts });
  }),
  http.post(`${B}/settings/contractor-merge`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ keep?: string; duplicate?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    return HttpResponse.json({ ok: true, keep: { id: '00000000-0000-4000-8000-0000000000c1', name: b.keep, type: 'cw_contractor' }, duplicate: { id: '00000000-0000-4000-8000-0000000000c2', name: b.duplicate, type: 'cw_contractor' }, moved: [], aliases: 1 });
  }),
  http.get(`${B}/settings/contractor-merge/log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: [{ duplicate_id: '00000000-0000-4000-8000-0000000000c3', duplicate_name: 'Acme Telecom Ltd', keep_id: '00000000-0000-4000-8000-0000000000c1', keep_name: 'Acme Telecom', merged_at: '2026-11-20T10:00:00Z', merged_by: 'Admin' }] });
  }),
  http.get(`${B}/settings/imports/merge`, () => { const g = guard(); if (g) return g; return HttpResponse.json(mergeView(), tag(MERGE.version)); }),
  http.put(`${B}/settings/imports/merge`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MERGE.version); if (p) return p;
    const b = await body<{ templates_owner?: boolean; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.templates_owner !== 'boolean') errs.push({ path: '/templates_owner', code: 'required' });
    if (errs.length) return fields(...errs);
    Object.assign(MERGE, { templates_owner: b.templates_owner!, version: MERGE.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(mergeView(), tag(MERGE.version));
  }),
  http.get(`${B}/settings/site-merge/log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: [{ duplicate_id: '00000000-0000-4000-8000-0000000000a1', duplicate_code: 'TRP-001-DUP', duplicate_name: 'Tripoli Central', keep_id: '00000000-0000-4000-8000-000000000001', keep_code: 'TRP-001', keep_name: 'Tripoli Central', merged_at: '2026-11-20T09:00:00Z', merged_by: 'Project Manager' }] });
  }),
  http.post(`${B}/settings/imports/match/test`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; values?: string[] }>(request);
    if (!['site', 'contractor', 'user'].includes(b.kind ?? '') || !Array.isArray(b.values) || !b.values.length || b.values.length > 50) return fields({ path: '/values', code: 'invalid' });
    const results = b.values.map((value) => {
      const n = value.trim().toLowerCase();
      const exact = n === 'trp-001';
      return { value, normalised: n, decision: exact ? 'match' as const : 'none' as const,
        candidates: exact ? [{ target_id: '00000000-0000-4000-8000-000000000001', code: 'TRP-001', label: 'Tripoli Central', score: 100, reason: 'code' as const }] : [] };
    });
    return HttpResponse.json({ thresholds: { auto: MATCH.auto, review: MATCH.review, gap: MATCH.gap }, results });
  }),

  // ------------------------------------------------------------------ 0.15.203 (P3): the notice of a new template version (Settings, Imports)
  http.get(`${B}/settings/template-change-notice`, () => { const g = guard(); if (g) return g; return HttpResponse.json(tplNoticeView(), tag(TN.version)); }),
  http.put(`${B}/settings/template-change-notice`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, TN.version); if (p) return p;
    const b = await body<{ enabled?: unknown; days?: unknown; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.days !== 'number' || !Number.isInteger(b.days) || b.days < 1 || b.days > 365) errs.push({ path: '/days', code: 'out_of_range' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (errs.length) return fields(...errs);
    if (TN.enabled === b.enabled && TN.days === b.days) return problem(409, 'invalid_transition', 'These values are already set.');
    Object.assign(TN, { enabled: b.enabled as boolean, days: b.days as number, version: TN.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(tplNoticeView(), tag(TN.version));
  }),


  // ------------------------------------------------------------------ 0.15.10860: Settings, Client Setup (client branding + trial period)
  http.get(`${B}/settings/client-setup`, () => { const g = guard(); if (g) return g; const j = clientSetupView(); return HttpResponse.json(j, tag(j.branding.version + j.trial.version)); }),
  http.put(`${B}/settings/client-setup/branding`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.enabled === true && String(b.client_name ?? '').trim().length < 2) errs.push({ path: '/client_name', code: 'invalid' });
    for (const k of ['primary_color', 'accent_color']) if (b[k] && !/^#[0-9a-fA-F]{6}$/.test(String(b[k]))) errs.push({ path: `/${k}`, code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, clientBranding.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const value = { ...b }; delete value.reason;
    const cur = { ...clientBranding } as Record<string, unknown>; delete cur.version; delete cur.updated_at; delete cur.updated_by;
    if (JSON.stringify(cur) === JSON.stringify(value)) return problem(409, 'invalid_transition', 'These are already the client branding settings.');
    Object.assign(clientBranding, value, { version: clientBranding.version + 1, updated_at: new Date().toISOString() });
    const j = clientSetupView(); return HttpResponse.json(j, tag(j.branding.version));
  }),
  http.put(`${B}/settings/client-setup/trial`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.duration_days !== 'number' || b.duration_days < 1 || b.duration_days > 365) errs.push({ path: '/duration_days', code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, clientTrial.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const value = { ...b }; delete value.reason;
    if (value.enabled === true && !value.started_at) value.started_at = clientTrial.started_at ?? new Date().toISOString();
    Object.assign(clientTrial, value, { version: clientTrial.version + 1, updated_at: new Date().toISOString() });
    const j = clientSetupView(); return HttpResponse.json(j, tag(j.trial.version));
  }),

  http.get(`${B}/settings/client-setup/footer`, () => { const g = needAdmin(); if (g) return g; const j = systemFooterView(); return HttpResponse.json(j, tag(j.version)); }),
  http.get(`${B}/health`, () => HttpResponse.json({ status: 'ok', checks: { database: 'ok', migrations: 'ok', storage: 'ok', mail: 'ok', integrity: 'ok', jobs: 'ok', pdf: 'ok' } })),
  http.put(`${B}/settings/client-setup/footer`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    const known = ['responsible_entity_en','responsible_entity_ar','contact_email','contact_url','jurisdiction_en','jurisdiction_ar','effective_date','show_on_login','show_in_settings','show_in_reports','links','reason'];
    for (const k of Object.keys(b)) if (!known.includes(k)) errs.push({ path: `/${k}`, code: 'unknown_field' });
    if (b.contact_email && !isFooterContactEmail(String(b.contact_email))) errs.push({ path: '/contact_email', code: 'invalid' });
    if (b.contact_url && !/^https:\/\/\S+$/.test(String(b.contact_url))) errs.push({ path: '/contact_url', code: 'invalid' });
    const links = (b.links ?? {}) as Record<string, Record<string, unknown>>;
    for (const k of FOOTER_KEYS) {
      const link = links[k];
      if (!link || typeof link.visible !== 'boolean') errs.push({ path: `/links/${k}/visible`, code: 'required' });
      else if (link.url && !/^https:\/\/\S+$/.test(String(link.url))) errs.push({ path: `/links/${k}/url`, code: 'invalid' });
    }
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, systemFooter.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const value = { ...b } as Record<string, unknown>; delete value.reason;
    const cur = { ...systemFooter } as Record<string, unknown>; delete cur.version; delete cur.updated_at; delete cur.updated_by;
    if (JSON.stringify(cur) === JSON.stringify(value)) return problem(409, 'invalid_transition', 'These are already the system footer settings.');
    Object.assign(systemFooter, value, { version: systemFooter.version + 1, updated_at: new Date().toISOString() });
    const j = systemFooterView(); return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/ui/public/system-footer`, () => { const j = systemFooterView(true); return HttpResponse.json(j, tag(j.version)); }),
  http.get(`${B}/settings/client-setup/trial/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...clientTrial, ...trialDerived() }); }),
  http.get(`${B}/ui/public/client-branding`, () => {
    if (!clientBranding.enabled || !clientBranding.show_on_login) return HttpResponse.json({ enabled: false, version: clientBranding.version }, tag(clientBranding.version));
    const { version, ...rest } = clientBranding;
    const restRec = rest as Record<string, unknown>; delete restRec.updated_at; delete restRec.updated_by;
    const logoAsset = identity().logo;
    const logo = clientBranding.show_on_login && logoAsset?.enabled && logoAsset.show_on_login ? { version: logoAsset.version, mime: logoAsset.mime } : null;
    return HttpResponse.json({ ...rest, logo, version }, tag(version));
  }),

  // ------------------------------------------------------------------ 0.15.41: Settings, Identity & themes (the organization default UI design)
  http.get(`${B}/settings/identity`, () => { const g = guard(); if (g) return g; const j = identityView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/identity`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ default_brand?: unknown; allow_user_choice?: unknown; defaults?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['default_brand', 'allow_user_choice', 'defaults', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (!isBrand(b.default_brand)) errs.push({ path: '/default_brand', code: 'invalid' });
    if (typeof b.allow_user_choice !== 'boolean') errs.push({ path: '/allow_user_choice', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (b.defaults !== undefined) {
      const d = b.defaults;
      if (d === null || typeof d !== 'object' || Array.isArray(d)) errs.push({ path: '/defaults', code: 'invalid' });
      else for (const [k, v] of Object.entries(d)) {
        const opts = (APPEARANCE_OPTIONS as Record<string, readonly string[]>)[k];
        if (!opts || typeof v !== 'string' || !opts.includes(v)) { errs.push({ path: '/defaults', code: 'invalid' }); break; }
      }
    }
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const nextDefaults = (b.defaults as Record<string, string> | undefined) ?? identity().defaults;
    if (identity().default_brand === b.default_brand && identity().allow_user_choice === b.allow_user_choice && JSON.stringify(nextDefaults) === JSON.stringify(identity().defaults)) return problem(409, 'invalid_transition', 'These are already the identity settings.');
    const v = viewer()!;
    Object.assign(identity(), { default_brand: b.default_brand, allow_user_choice: b.allow_user_choice, defaults: nextDefaults, version: identity().version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = identityView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.1661: the AI connection (Settings > AI), access off by default (no read, no write); a provider key is write-only; the calls page is the per-use audit
  http.get(`${B}/settings/ai`, () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (!isAdmin()) return HttpResponse.json({ enabled: c.access !== 'off', access: c.access, features: c.features, can_edit: false });
    const j = { ...c, enabled: c.access !== 'off', can_edit: true, usage: { today: aiCalls().length, mine_today: aiCalls().length }, semantic: { settings: { sources: aiSemantic().sources, embedding_dim: aiSemantic().embedding_dim, chunk_chars: aiSemantic().chunk_chars, chunk_overlap: aiSemantic().chunk_overlap, max_candidates: aiSemantic().max_candidates }, version: aiSemantic().version, sources: aiSemanticState() }, visual: { settings: aiVisual().settings, version: aiVisual().version, counts: {} } };
    return HttpResponse.json(j, tag(c.version));
  }),
  http.put(`${B}/settings/ai`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string; features?: Record<string, unknown>; providers?: Record<string, Record<string, unknown>> }>(request);
    const known = ['access', 'provider', 'providers', 'external_allowed', 'fallback', 'features', 'per_user_daily', 'global_daily', 'keep_text', 'redact', 'retention_days', 'memory', 'ask', 'governance', 'reason'];
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !known.includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const FEATS = ['draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'doc_pdf', 'ask', 'ask_memory', 'semantic_index', 'visual_inspection'];
    const provBad = (kind: string, p: Record<string, unknown> | undefined) => !p || typeof p !== 'object' || Object.keys(p).some((k) => !['endpoint_url', 'models', 'default_model', 'timeout_ms', 'embeddings_model'].includes(k))
      || typeof p.endpoint_url !== 'string' || String(p.endpoint_url).length > 200
      || (String(p.endpoint_url) !== '' && !/^https?:\/\/\S+$/.test(String(p.endpoint_url)))
      || (kind === 'external' && String(p.endpoint_url) !== '' && !String(p.endpoint_url).startsWith('https://'))
      || !Array.isArray(p.models) || p.models.length > 20 || p.models.some((m) => typeof m !== 'string' || (m as string).length < 1 || (m as string).length > 120)
      || typeof p.default_model !== 'string' || (String(p.default_model) !== '' && !(p.models as string[]).includes(String(p.default_model)))
      || typeof p.embeddings_model !== 'string' || (p.embeddings_model as string).length > 120
      || typeof p.timeout_ms !== 'number' || p.timeout_ms < 3000 || p.timeout_ms > 120000;
    if (!['off', 'read', 'read_write'].includes(String(b.access)) || !['local', 'external'].includes(String(b.provider))
      || !b.providers || typeof b.providers !== 'object' || Object.keys(b.providers).some((k) => !['local', 'external'].includes(k))
      || provBad('local', b.providers?.local) || provBad('external', b.providers?.external)
      || typeof b.external_allowed !== 'boolean' || typeof b.fallback !== 'boolean'
      || !b.features || typeof b.features !== 'object' || Object.keys(b.features).some((k) => !FEATS.includes(k)) || Object.values(b.features).some((v) => typeof v !== 'boolean')
      || typeof b.per_user_daily !== 'number' || b.per_user_daily < 1 || b.per_user_daily > 1000
      || typeof b.global_daily !== 'number' || b.global_daily < 1 || b.global_daily > 100000
      || typeof b.keep_text !== 'boolean'
      || !Array.isArray(b.redact) || b.redact.length > 50 || b.redact.some((r) => typeof r !== 'string' || (r as string).length < 1 || (r as string).length > 100)
      || typeof b.retention_days !== 'number' || b.retention_days < 7 || b.retention_days > 3650) errs.push({ path: '/config', code: 'invalid' });
    if (b.features?.doc_pdf === true && b.features?.doc_reading !== true) errs.push({ path: '/features/doc_pdf', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, aiConfig().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = aiConfig();
    const next = { access: b.access, provider: b.provider, providers: b.providers, external_allowed: b.external_allowed, fallback: b.fallback, features: b.features, per_user_daily: b.per_user_daily, global_daily: b.global_daily, keep_text: b.keep_text, redact: b.redact, retention_days: b.retention_days, memory: (b as { memory?: unknown }).memory ?? cur.memory, ask: b.ask ?? cur.ask, governance: b.governance ?? cur.governance };
    if (JSON.stringify(next) === JSON.stringify({ access: cur.access, provider: cur.provider, providers: cur.providers, external_allowed: cur.external_allowed, fallback: cur.fallback, features: cur.features, per_user_daily: cur.per_user_daily, global_daily: cur.global_daily, keep_text: cur.keep_text, redact: cur.redact, retention_days: cur.retention_days, memory: cur.memory, ask: cur.ask, governance: cur.governance })) return problem(409, 'invalid_transition', 'This is already the AI configuration.');
    const v = viewer()!;
    Object.assign(cur, next, { version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id ?? null } });
    save();
    const j = { ...cur, enabled: cur.access !== 'off', can_edit: true, usage: { today: aiCalls().length, mine_today: aiCalls().length } };
    return HttpResponse.json(j, tag(j.version));
  }),
  http.put(`${B}/settings/ai/semantic`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ sources?: Record<string, unknown>; embedding_dim?: number; chunk_chars?: number; chunk_overlap?: number; max_candidates?: number; reason?: string }>(request);
    const KINDS = ['documents', 'messages', 'mail', 'calendar', 'dashboards'];
    const errs: { path: string; code: string }[] = [];
    if (!b.sources || typeof b.sources !== 'object' || Object.keys(b.sources).some((k) => !KINDS.includes(k)) || Object.values(b.sources).some((v) => typeof v !== 'boolean')
      || typeof b.embedding_dim !== 'number' || b.embedding_dim < 384 || b.embedding_dim > 3072
      || typeof b.chunk_chars !== 'number' || b.chunk_chars < 500 || b.chunk_chars > 4000
      || typeof b.chunk_overlap !== 'number' || b.chunk_overlap < 0 || b.chunk_overlap > 400 || b.chunk_overlap >= b.chunk_chars
      || typeof b.max_candidates !== 'number' || b.max_candidates < 1 || b.max_candidates > 100) errs.push({ path: '/semantic', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, aiSemantic().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = aiSemantic();
    const next = { sources: b.sources, embedding_dim: b.embedding_dim, chunk_chars: b.chunk_chars, chunk_overlap: b.chunk_overlap, max_candidates: b.max_candidates };
    if (JSON.stringify(next) === JSON.stringify({ sources: cur.sources, embedding_dim: cur.embedding_dim, chunk_chars: cur.chunk_chars, chunk_overlap: cur.chunk_overlap, max_candidates: cur.max_candidates })) return problem(409, 'invalid_transition', 'This is already the semantic configuration.');
    const reindex = cur.embedding_dim !== b.embedding_dim;
    const v = viewer()!;
    Object.assign(cur, next, { version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id ?? null } });
    save();
    return HttpResponse.json({ settings: { sources: cur.sources, embedding_dim: cur.embedding_dim, chunk_chars: cur.chunk_chars, chunk_overlap: cur.chunk_overlap, max_candidates: cur.max_candidates }, version: cur.version, sources: aiSemanticState(), reindex_required: reindex }, tag(cur.version));
  }),
  http.put(`${B}/settings/ai/visual`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const { reason, ...settings } = b;
    if (!Array.isArray(settings.scope_kinds) || !settings.scope_kinds.length || typeof settings.max_images !== 'number' || settings.max_images < 1 || settings.max_images > 4) return fields({ path: '/visual', code: 'invalid' });
    if ((reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, aiVisual().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (JSON.stringify(settings) === JSON.stringify(aiVisual().settings)) return problem(409, 'invalid_transition', 'This is already the visual configuration.');
    aiVisual().settings = settings; aiVisual().version += 1; save();
    return HttpResponse.json({ settings: aiVisual().settings, version: aiVisual().version, counts: {} }, tag(aiVisual().version));
  }),
  http.post(`${B}/ai/visual-inspection`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !(c.features as Record<string, boolean>).visual_inspection) return problem(403, 'forbidden', 'Visual inspection is off.');
    const b = await body<{ checklist?: { code: string; label: string; expected?: string }[]; images?: { filename: string }[]; site_id?: string; task_id?: string; document_file_id?: string; kcp_code?: string; quality_ref?: string; region_id?: number }>(request);
    if (!b.checklist?.length || !b.images?.length) return problem(422, 'validation_failed', 'A checklist and at least one image are needed.');
    const now = new Date().toISOString();
    const row: Record<string, unknown> = { id: `b1000000-0000-4000-8000-${String(aiVisualRows().length + 1).padStart(12, '0')}`, status: 'draft', region_id: b.region_id ?? 5,
      site_id: b.site_id ?? null, task_id: b.task_id ?? null, slot_id: null, document_file_id: b.document_file_id ?? null,
      quality_ref: b.quality_ref ?? null, kcp_code: b.kcp_code ?? null, site_code: null, task_code: null, photo_name: null,
      checklist: b.checklist, summary: 'Mock visual draft for human review.', overall_confidence: 0.8, low_confidence: [],
      findings: b.checklist.map((x) => ({ code: x.code, status: 'unclear', confidence: 0.8, evidence: 'mock evidence', note: 'reviewer to confirm' })),
      diff: b.checklist.map((x) => ({ code: x.code, label: x.label, expected: x.expected ?? null, observed: 'unclear', confidence: 0.8, evidence: 'mock evidence' })),
      sources: b.images.map((i) => ({ entity: 'upload', id: i.filename, display: i.filename })),
      human_decision_required: true, auto_accepted: false, created_at: now, expires_at: now };
    aiVisualRows().push(row); save();
    return HttpResponse.json(row);
  }),
  http.get(`${B}/ai/visual-inspection`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [...aiVisualRows()].reverse() }); }),
  http.get(`${B}/ai/visual-inspection/stats`, () => { const g = guard(); if (g) return g; const rows = aiVisualRows(); return HttpResponse.json({ counts: { draft: rows.filter((r) => r.status === 'draft').length }, pending: rows.filter((r) => r.status === 'draft' || r.status === 'requested').length, avg_confidence: rows.length ? 0.8 : null, cost_today: 0, by_site: [], auto_accepted: false }); }),
  http.post(`${B}/ai/visual-inspection/:id/decision`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ decision?: string; reason?: string }>(request);
    const row = aiVisualRows().find((r) => r.id === params.id);
    if (!row) return problem(404, 'not_found', 'Not found');
    if (row.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be decided.');
    if (b.decision === 'rejected' && (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    row.status = b.decision; row.human_decision_required = false; save();
    return HttpResponse.json(row);
  }),
  http.put(`${B}/settings/ai/key`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ provider?: string; key?: string; reason?: string }>(request);
    if (!['local', 'external'].includes(String(b.provider))) return fields({ path: '/provider', code: 'invalid' });
    if (typeof b.key !== 'string' || b.key.length < 8 || b.key.length > 500) return fields({ path: '/key', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const cur = aiConfig();
    Object.assign(cur, { has_key: { ...cur.has_key, [String(b.provider)]: true }, updated_at: new Date().toISOString() });
    save();
    const j = { ...cur, enabled: cur.access !== 'off', can_edit: true, usage: { today: aiCalls().length, mine_today: aiCalls().length } };
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/ai/calls`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: [...aiCalls()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 200) });
  }),

  // ------------------------------------------------------------------ 0.15.2020: the AI write side (off by default; the model proposes, the asker approves, the existing doors run it as that person).
  ...(() => {
    const SC = ['draft_records', 'comments', 'status_moves', 'documents'];
    type WReq = { id: string; scope: string; kind: string; status: string; approval_required: boolean; target: Record<string, unknown>; payload: Record<string, unknown>; dry_run: Record<string, unknown>; client_id: string; created_at: string; error_code: string | null; second_approved?: boolean; owner?: string };
    type WState = { cfg: { enabled: boolean; scopes: Record<string, { enabled: boolean; approval_required: boolean }>; per_user_daily_writes: number; global_daily_writes: number; second_approver?: boolean }; keys: Record<string, boolean>; reqs: WReq[] };
    const st = (): WState => {
      const c = aiConfig() as unknown as { aiWrite?: WState };
      return (c.aiWrite ??= { cfg: { enabled: false, scopes: Object.fromEntries(SC.map((k) => [k, { enabled: false, approval_required: true }])), per_user_daily_writes: 20, global_daily_writes: 500 }, keys: {}, reqs: [] });
    };
    const view = () => {
      const c = aiConfig(), w = st();
      const usable = c.access === 'read_write' && w.cfg.enabled;
      const scopes = Object.fromEntries(SC.map((k) => [k, usable && w.cfg.scopes[k]!.enabled && !!w.keys[k]]));
      const j: Record<string, unknown> = { can_write: usable && isAdmin(), scopes, can_edit: isAdmin(), second_approver: w.cfg.second_approver === true };
      if (isAdmin()) Object.assign(j, { write: w.cfg, access: c.access, version: c.version, has_key: w.keys, usage: { today: w.reqs.length, mine_today: w.reqs.length } });
      return j;
    };
    return [
      http.get(`${B}/ai/write`, () => { const g = guard(); if (g) return g; return HttpResponse.json(view(), tag(aiConfig().version)); }),
      http.put(`${B}/settings/ai/write`, async ({ request }) => {
        const g = needAdmin(); if (g) return g;
        const p = ver(request, aiConfig().version); if (p) return p;
        const b = await body<{ enabled?: unknown; scopes?: Record<string, { enabled?: unknown; approval_required?: unknown }>; per_user_daily_writes?: unknown; global_daily_writes?: unknown; second_approver?: unknown; emergency_stop?: unknown; reason?: string }>(request);
        const bad = typeof b.enabled !== 'boolean' || !b.scopes || SC.some((k) => typeof b.scopes![k]?.enabled !== 'boolean' || typeof b.scopes![k]?.approval_required !== 'boolean')
          || typeof b.per_user_daily_writes !== 'number' || b.per_user_daily_writes < 1 || b.per_user_daily_writes > 500 || typeof b.global_daily_writes !== 'number' || b.global_daily_writes < 1 || b.global_daily_writes > 50000;
        if (bad) return fields({ path: '/write', code: 'invalid' });
        if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
        if (!stepUpValid()) return stepUp();
        const w = st();
        w.cfg = { enabled: b.enabled as boolean, scopes: Object.fromEntries(SC.map((k) => [k, { enabled: b.scopes![k]!.enabled as boolean, approval_required: b.scopes![k]!.approval_required as boolean }])), per_user_daily_writes: b.per_user_daily_writes as number, global_daily_writes: b.global_daily_writes as number, second_approver: b.second_approver === true };
        aiConfig().version += 1; save();
        return HttpResponse.json(view(), tag(aiConfig().version));
      }),
      http.put(`${B}/settings/ai/write/key`, async ({ request }) => {
        const g = needAdmin(); if (g) return g;
        const b = await body<{ scope?: string; key?: string; reason?: string }>(request);
        if (!SC.includes(String(b.scope))) return fields({ path: '/scope', code: 'invalid' });
        if (typeof b.key !== 'string' || b.key.length < 8 || b.key.length > 500) return fields({ path: '/key', code: 'invalid' });
        if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
        if (!stepUpValid()) return stepUp();
        st().keys[String(b.scope)] = true; save();
        return HttpResponse.json(view());
      }),
      http.get(`${B}/ai/write/requests`, ({ request }) => {
        const g = guard(); if (g) return g;
        const pending = new URL(request.url).searchParams.get('pending') === '1';
        const items = st().reqs.filter((x) => (pending ? x.status === 'proposed' && !x.second_approved && x.owner === 'other' && st().cfg.second_approver === true : x.owner !== 'other'));
        return HttpResponse.json({ items: [...items].reverse() });
      }),
      http.post(`${B}/ai/write/requests/:id/second`, ({ params }) => {
        const g = guard(); if (g) return g;
        const r = st().reqs.find((x) => x.id === params.id);
        if (!r || r.owner !== 'other') return problem(404, 'not_found', 'Not found');
        if (!st().cfg.second_approver || r.status !== 'proposed' || r.second_approved) return problem(409, 'invalid_transition', 'Not possible now.');
        r.second_approved = true; save();
        return HttpResponse.json(r);
      }),
      http.post(`${B}/ai/write/qc`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { records?: unknown[] }; return HttpResponse.json({ enabled: true, decision: 'pass', findings: [], counts: { blocker: 0, warning: 0, note: 0 }, quarantined: [], auto_final_approval: false, human_decision_required: false, records_checked: b.records?.length ?? 0 }); }),
      http.post(`${B}/ai/write/preview`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { scope: string; proposal: unknown }; return HttpResponse.json({ executed: false, stored: false, scope: b.scope, proposal: b.proposal, dry_run: { records_affected: 1, diff: [] }, qc: { decision: 'pass' }, approval_required: true, auto_final_approval: false, rollback_plan: { requires_approval: true, executed: false } }); }),
      http.post(`${B}/ai/write/requests/:id/rollback-preview`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: params.id, executed: false, approval_required: true, rollback_plan: { requires_approval: true } }); }),
      http.post(`${B}/ai/write/propose`, async ({ request }) => {
        const g = guard(); if (g) return g;
        const b = await body<{ scope?: string; client_id?: string; instruction?: string; target?: Record<string, string> }>(request);
        const v = view() as { can_write: boolean; scopes: Record<string, boolean> };
        if (!SC.includes(String(b.scope)) || typeof b.client_id !== 'string' || b.client_id.length < 8 || (b.instruction ?? '').trim().length < 3) return fields({ path: '/instruction', code: 'invalid' });
        if (!v.can_write || !v.scopes[String(b.scope)]) return problem(409, 'invalid_transition', 'AI writing is switched off for this scope.');
        const w = st();
        const dup = w.reqs.find((r) => r.client_id === b.client_id); if (dup) return HttpResponse.json(dup, { status: 201 });
        const scope = String(b.scope);
        const r: WReq = { id: `00000000-0000-4000-8000-${String(w.reqs.length + 1).padStart(12, '0')}`, scope, kind: scope === 'comments' ? 'comment_task' : 'record_create', status: 'proposed', approval_required: scope === 'status_moves' || w.cfg.scopes[scope]!.approval_required,
          target: b.target ?? {}, payload: { text: b.instruction }, dry_run: { would: scope === 'comments' ? 'post this comment as you' : 'create a draft record', text: b.instruction }, client_id: b.client_id, created_at: new Date().toISOString(), error_code: null, second_approved: false };
        w.reqs.push(r);
        if (!r.approval_required) r.status = 'applied';
        save();
        return HttpResponse.json(r, { status: 201 });
      }),
      http.post(`${B}/ai/write/requests/:id/approve`, ({ params }) => {
        const g = guard(); if (g) return g;
        const r = st().reqs.find((x) => x.id === params.id); if (!r) return problem(404, 'not_found', 'Not found');
        if (r.status !== 'proposed') return problem(409, 'invalid_transition', 'This proposal is already settled.');
        if (st().cfg.second_approver && !r.second_approved) return problem(409, 'invalid_transition', 'A second approver is needed first.');
        r.status = 'applied'; save();
        return HttpResponse.json(r);
      }),
      http.post(`${B}/settings/ai/write/confirm`, () => { const g = guard(); if (g) return g; return HttpResponse.json(view(), tag(aiConfig().version)); }),
      http.post(`${B}/settings/ai/write/review`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { findings: string }; return HttpResponse.json({ id: 'mock-review', findings: b.findings }, { status: 201 }); }),
      http.get(`${B}/ai/write/plc-external/settings`, () => { const g = guard(); if (g) return g; const w = st() as unknown as { cfg: { plc_external?: unknown } }; return HttpResponse.json({ plc_external: w.cfg.plc_external ?? { enabled: false, connectors: [] }, read_only: true, external_write: false, training_allowed: false }); }),
      http.post(`${B}/ai/write/plc-external/assess`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { connector_key: string; source: string }; const w = st() as unknown as { cfg: { plc_external?: { enabled?: boolean; connectors?: { key: string; enabled: boolean; sources: Record<string, boolean> }[] } } }; const ext = w.cfg.plc_external; const conn = ext?.connectors?.find((x) => x.key === b.connector_key); if (!ext?.enabled || !conn?.enabled || conn.sources[b.source] !== true) return problem(422, 'validation_failed', 'PLC external read refused.'); return HttpResponse.json({ ok: true, executed: false, read_only: true, external_write: false, source_enabled: true, kill_switch_active: false, problems: [], egress: { ok: true, send: [], dropped: [], problems: [] }, facts: { state: 'unavailable', values: [], usable_count: 0 }, manual_fallback: true }); }),
      http.post(`${B}/ai/write/ops-plan`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { instruction: string }; return HttpResponse.json({ status: 'draft', executed: false, instruction: b.instruction, steps: [{ step: 1, kind: 'trigger', detail: 'manual start' }, { step: 2, kind: 'simulate', detail: 'dry-run' }, { step: 3, kind: 'approval', detail: 'named approver' }], simulation: { records_affected: 0, note: 'estimate only' }, loops: [], impact: { risk: 'low', approval_required: true }, activation: 'automation centre' }); }),
      http.post(`${B}/ai/write/requests/:id/reject`, ({ params }) => {
        const g = guard(); if (g) return g;
        const r = st().reqs.find((x) => x.id === params.id); if (!r) return problem(404, 'not_found', 'Not found');
        if (r.status !== 'proposed') return problem(409, 'invalid_transition', 'This proposal is already settled.');
        r.status = 'rejected'; save();
        return HttpResponse.json(r);
      }),
    ];
  })(),

  // ------------------------------------------------------------------ 0.15.1661+: POST /ai/draft-text (the draft feature: access read or read_write and the feature switch on; the answer cites the site it read)
  http.post(`${B}/ai/draft-text`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.draft_text) return problem(403, 'forbidden', 'The draft feature is off.');
    const b = await body<{ site_id?: unknown; instruction?: unknown }>(request);
    const id = typeof b.site_id === 'string' ? b.site_id : '';
    const i = siteIndex(id);
    if (i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'The site does not exist or is not visible to you.');
    const m = siteMeta(i);
    const text = `${m.code} ${m.name} is ${m.status.replace(/_/g, ' ')}. Progress is at stage ${m.p} of 10 in cluster ${m.cluster}.${typeof b.instruction === 'string' && b.instruction.trim() ? ' Note: ' + b.instruction.trim() : ''}`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'draft_text', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: text.length + 40, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: [{ entity: 'site', id: m.id, display: `${m.code} ${m.name}` }] });
  }),
  // ------------------------------------------------------------------ POST /ai/doc-reading (one image in, fields out; the upload is the source)
  http.post(`${B}/ai/doc-reading`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.doc_reading) return problem(403, 'forbidden', 'The document reading feature is off.');
    const b = await body<{ filename?: unknown; mime?: unknown; content_base64?: unknown }>(request);
    const filename = typeof b.filename === 'string' && b.filename.trim() ? b.filename.trim() : '';
    const isPdf = b.mime === 'application/pdf';
    if (isPdf && !c.features.doc_pdf) return problem(403, 'forbidden', 'This AI feature is switched off.');
    if (!filename || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(String(b.mime)) || typeof b.content_base64 !== 'string' || b.content_base64.length < 8 || b.content_base64.length > 14_000_000) return problem(422, 'validation_failed', 'A JPEG, PNG or WebP image, or a PDF of up to 10 MB, is needed.');
    const text = isPdf ? `number: DN-77 [${filename}, p.1]\npallets: 4 [${filename}, p.2]` : `number: DN-77\ndate: 2026-11-30\npallets: 4`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: isPdf ? 'doc_pdf' : 'doc_reading', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: b.content_base64.length, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: isPdf ? [1, 2].map((n) => ({ entity: 'upload', id: `${filename}#${n}`, display: `${filename}, p.${n}` })) : [{ entity: 'upload', id: filename, display: filename }] });
  }),

  // ------------------------------------------------------------------ POST /ai/data-quality (the mock reports one canned duplicate pair of the visible sites)
  http.post(`${B}/ai/data-quality`, async () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.data_quality) return problem(403, 'forbidden', 'The data quality feature is off.');
    const m0 = siteMeta(0), m1 = siteMeta(1);
    const text = `Possible duplicate: ${m0.code} "${m0.name}" and ${m1.code} "${m1.name}" - confirm they are two different sites. ${siteMeta(2).code} has no coordinates - fill them from the survey.`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'data_quality', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: 120, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: [m0, m1, siteMeta(2)].map((m) => ({ entity: 'site', id: m.id, display: `${m.code} ${m.name}` })) });
  }),

  // ------------------------------------------------------------------ POST /ai/search (natural-language search: the mock maps a few word shapes, the rest is a text search)
  http.post(`${B}/ai/search`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.nl_search) return problem(403, 'forbidden', 'The search feature is off.');
    const b = await body<{ question?: unknown }>(request);
    const q0 = typeof b.question === 'string' ? b.question.trim() : '';
    if (!q0) return problem(422, 'validation_failed', 'The question is empty.');
    const lower = q0.toLowerCase();
    const filter = {
      overall_status: (/hold/.test(lower) ? 'on_hold' : /complete|done/.test(lower) ? 'completed' : /not started/.test(lower) ? 'not_started' : /progress/.test(lower) ? 'in_progress' : null) as string | null,
      region_id: null as number | null,
      overdue: /overdue|late/.test(lower) ? (true as const) : null,
      q: null as string | null,
    };
    const all = Array.from({ length: SITE_COUNT }, (_, i) => siteMeta(i)).filter((m) => !filter.overall_status || m.status === filter.overall_status);
    const sample = all.slice(0, 6);
    const text = `Filter: ${filter.overall_status ? 'status = ' + filter.overall_status.replace(/_/g, ' ') : 'all sites'}${filter.overdue ? ', with overdue open tasks' : ''}. ${all.length} sites match.`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'nl_search', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: q0.length + 40, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, filter, total: all.length, sources: sample.map((m) => ({ entity: 'site', id: m.id, display: `${m.code} ${m.name}` })) });
  }),

  // ------------------------------------------------------------------ POST /ai/summarize (the summarize feature: the task status of one site, cited)
  http.post(`${B}/ai/summarize`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.summarize) return problem(403, 'forbidden', 'The summarize feature is off.');
    const b = await body<{ site_id?: unknown }>(request);
    const id = typeof b.site_id === 'string' ? b.site_id : '';
    const i = siteIndex(id);
    if (i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'The site does not exist or is not visible to you.');
    const m = siteMeta(i);
    const text = `${m.code} ${m.name}: ${m.p} of 10 stages approved, status ${m.status.replace(/_/g, ' ')}.`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'summarize', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: 80, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: [{ entity: 'site', id: m.id, display: `${m.code} ${m.name}` }] });
  }),

  // ------------------------------------------------------------------ GET /ai/records/:kind/:id (0.15.9586: the AI record reader; caller RLS, masked fields omitted, hidden record = 404)
  http.get(`${B}/ai/records/:kind/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const kind = String(params.kind);
    const id = String(params.id);
    if (!['register-record', 'task', 'document', 'company', 'warehouse-item'].includes(kind)) return problem(400, 'validation_failed', 'Unknown record kind.');
    const i = siteIndex(id);
    if (i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    const m = siteMeta(i);
    return HttpResponse.json({ kind, id, display: `${m.code} ${m.name}`, fields: [{ code: 'site_code', value: m.code }, { code: 'name', value: m.name }, { code: 'status', value: m.status }] });
  }),

  // ------------------------------------------------------------------ POST /ai/records/list|open|aggregate (0.15.9587: the multi-record path over the reader, capped per call from Settings)
  http.post(`${B}/ai/records/list`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const b = (await request.json()) as { kind: string; q?: string; cursor?: number; limit?: number };
    const cap = 20;
    const all = Array.from({ length: SITE_COUNT }, (_, i) => ({ id: siteIdOf(i), display: `${siteMeta(i).code} ${siteMeta(i).name}` }))
      .filter((x) => !b.q || x.display.toLowerCase().includes(b.q.toLowerCase()));
    const take = Math.max(1, Math.min(b.limit ?? cap, cap));
    const skip = Math.max(0, b.cursor ?? 0);
    const items = all.slice(skip, skip + take);
    return HttpResponse.json({ kind: b.kind, items, total: all.length, next_cursor: skip + items.length < all.length ? skip + items.length : null, max_records: cap });
  }),
  http.post(`${B}/ai/records/open`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const b = (await request.json()) as { items: { kind: string; id: string }[] };
    const cap = 20;
    if (b.items.length > cap) return problem(422, 'validation_failed', `One call opens at most ${cap} records.`);
    const records = b.items
      .filter((it) => siteIndex(it.id) >= 0 && siteIndex(it.id) < SITE_COUNT)
      .map((it) => { const m = siteMeta(siteIndex(it.id)); return { kind: it.kind, id: it.id, display: `${m.code} ${m.name}`, fields: [{ code: 'site_code', value: m.code }, { code: 'name', value: m.name }] }; });
    return HttpResponse.json({ records, max_records: cap });
  }),
  http.post(`${B}/ai/records/aggregate`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const b = (await request.json()) as { kind: string; q?: string };
    const cap = 20;
    const all = Array.from({ length: SITE_COUNT }, (_, i) => `${siteMeta(i).code} ${siteMeta(i).name}`)
      .filter((x) => !b.q || x.toLowerCase().includes(b.q.toLowerCase()));
    return HttpResponse.json({ kind: b.kind, total: all.length, max_records: cap });
  }),

  // ------------------------------------------------------------------ POST /ai/ask (0.15.9588: the free-form ask over the reader; the answer cites the records read; audited ai_calls)
  http.post(`${B}/ai/ask`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    if (!(c as { features?: Record<string, boolean> }).features?.ask) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const b = (await request.json()) as { question: string; records?: { kind: string; id: string }[]; session_id?: string; context?: Record<string, unknown>; clarification_answer?: string };
    const cap = 20;
    if (b.records && b.records.length > cap) return problem(422, 'validation_failed', `One call reads at most ${cap} records.`);
    let session: AiAskSessionRec | undefined;
    if (b.session_id) {
      if (!(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
      session = aiAskSessions().find((s) => s.id === b.session_id && s.expires_at > new Date().toISOString());
      if (!session) return problem(404, 'not_found', 'No such session.');
    }
    const state: Record<string, unknown> = { ...(session?.state ?? {}), ...(b.context ? { context: b.context } : {}), ...(b.clarification_answer ? { clarification_answer: b.clarification_answer } : {}) };
    if (!b.clarification_answer && /(fix|correct)/i.test(b.question) && /(number|value)/i.test(b.question)) {
      const clarification = { code: 'ambiguous_correction', question_en: 'Do you mean correcting the report definition, or the source data itself?', question_ar: 'هل تقصد تصحيح تعريف التقرير أم البيانات المصدر نفسها؟', options: [
        { id: 'report_definition', label_en: 'Report definition', label_ar: 'تعريف التقرير', effect_en: 'No data changes.', effect_ar: 'لا تتغير أي بيانات.' },
        { id: 'source_data', label_en: 'Source data', label_ar: 'البيانات المصدر', effect_en: 'Only a proposal is prepared.', effect_ar: 'يُجهَّز مقترح فقط.' } ] };
      if (session) { session.state = state; save(); }
      return HttpResponse.json({ id: null, text: clarification.question_en, sources: [], bundle: { version: 1, request_id: null, execution_status: 'needs_clarification', answer: clarification.question_en, table: { columns: [], rows: [], truncated: false }, chart: { type: 'bar', title_en: 'Records read by kind', title_ar: 'السجلات المقروءة حسب النوع', series: [] }, citations: [], plan: { intent: 'clarify', entities: [], filters: {}, period: null, grain: 'record', limit: 0, records_read: 0, semantic: false, as_of: new Date().toISOString() }, qc_warnings: [], clarification, proposed_actions: [], state } });
    }
    const sources = (b.records ?? [])
      .filter((it) => siteIndex(it.id) >= 0 && siteIndex(it.id) < SITE_COUNT)
      .map((it) => { const m = siteMeta(siteIndex(it.id)); return { entity: it.kind, id: it.id, display: `${m.code} ${m.name}` }; });
    const now = new Date().toISOString();
    const text = sources.length ? 'From the records: all in order.' : 'General wording, no records used.';
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'ask', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: b.question.length, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    if (session) {
      session.state = { ...state, turn_count: session.turns.length + 1, last_question: b.question.slice(0, 500), last_sources: sources };
      session.turns.push({ seq: session.turns.length + 1, question: b.question, answer: text, sources, created_at: now });
      if (session.title === '') session.title = b.question.slice(0, 120);
      session.updated_at = now;
      session.expires_at = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      save();
    }
    const citations = sources.map((s) => ({ ...s, citation_id: `${s.entity}:${s.id}`, open: { api: `/ai/records/${s.entity}/${s.id}`, web: s.entity === 'company' ? `/companies/${s.id}` : null }, as_of: now }));
    const byKind = new Map<string, string[]>();
    for (const c of citations) byKind.set(c.entity, [...(byKind.get(c.entity) ?? []), c.citation_id]);
    const bundle = { version: 1, request_id: rec.id, execution_status: sources.length ? 'answered' : 'no_evidence', answer: text,
      table: { columns: ['kind', 'display', 'field', 'value', 'citation_id'], rows: sources.map((s) => ({ kind: s.entity, display: s.display, field: 'display', value: s.display, citation_id: `${s.entity}:${s.id}` })), truncated: false },
      chart: { type: 'bar', title_en: 'Records read by kind', title_ar: 'السجلات المقروءة حسب النوع', series: [...byKind.entries()].map(([label, ids]) => ({ label, value: ids.length, citation_ids: ids })) },
      citations, plan: { intent: 'answer_from_permitted_records', entities: [...byKind.keys()], filters: ((b.context?.filters as Record<string, unknown>) ?? {}), period: (b.context?.period as { from: string; to: string } | undefined) ?? null, grain: 'record', limit: cap, records_read: sources.length, semantic: false, as_of: now },
      qc_warnings: sources.length ? [] : [{ code: 'no_evidence', detail_en: 'No permitted records support an answer; nothing was invented.', detail_ar: 'لا سجلات مصرح بها تدعم إجابة؛ لم يُختلق شيء.' }],
      clarification: null,
      proposed_actions: session ? ['task', 'report', 'decision'].map((kind) => ({ kind, status: 'proposed', endpoint: '/ai/ask/convert', requires_session: true })) : [],
      state: session?.state ?? state };
    return HttpResponse.json({ id: rec.id, text, sources, bundle });
  }),
  // ------------------------------------------------------------------ 0.15.9734: ask memory sessions (ITEM-ASK-MEMORY; owner-only, 24-hour expiry, switch off by default)
  http.post(`${B}/ai/ask/convert`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (!(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const b = (await request.json()) as { session_id: string; kind: string; title: string; note?: string };
    const session = aiAskSessions().find((s) => s.id === b.session_id && s.expires_at > new Date().toISOString());
    if (!session) return problem(404, 'not_found', 'No such session.');
    const proposal = { id: `a3000000-0000-4000-8000-${String(((session.state?.proposals as unknown[]) ?? []).length + 1).padStart(12, '0')}`, kind: b.kind, title: b.title, note: b.note ?? '', status: 'proposed', created_at: new Date().toISOString() };
    session.state = { ...(session.state ?? {}), proposals: [...(((session.state?.proposals as unknown[]) ?? [])), proposal] };
    save();
    return HttpResponse.json({ proposal, execution_status: 'proposed' });
  }),
  http.post(`${B}/ai/ask/sessions`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    if (!(c as { features?: Record<string, boolean> }).features?.ask || !(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const now = new Date().toISOString();
    const live = aiAskSessions().filter((s) => s.expires_at > now);
    if (live.length >= 20) { const oldest = live[0]; if (oldest) oldest.expires_at = now; }
    const reqBody = (await request.json().catch(() => ({}))) as { context?: Record<string, unknown> };
    const s: AiAskSessionRec = { id: `a2000000-0000-4000-8000-${String(aiAskSessions().length + 1).padStart(12, '0')}`, title: '', created_at: now, updated_at: now, expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(), state: reqBody.context ? { context: reqBody.context } : {}, turns: [] };
    aiAskSessions().push(s); save();
    const pub = { ...s, turns: undefined };
    return HttpResponse.json(pub);
  }),
  http.get(`${B}/ai/ask/sessions`, () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (!(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const now = new Date().toISOString();
    return HttpResponse.json(aiAskSessions().filter((s) => s.expires_at > now).sort((a, b2) => b2.updated_at.localeCompare(a.updated_at)).slice(0, 20).map((s) => ({ ...s, turns: undefined })));
  }),
  http.get(`${B}/ai/ask/sessions/:session_id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const now = new Date().toISOString();
    const s = aiAskSessions().find((x) => x.id === params.session_id && x.expires_at > now);
    if (!s) return problem(404, 'not_found', 'No such session.');
    return HttpResponse.json(s);
  }),
  http.delete(`${B}/ai/ask/sessions/:session_id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = aiAskSessions().findIndex((x) => x.id === params.session_id);
    if (i < 0) return problem(404, 'not_found', 'No such session.');
    aiAskSessions().splice(i, 1); save();
    return HttpResponse.json({ ok: true });
  }),
  // ------------------------------------------------------------------ AI-11.01: training on simulation data only (approved catalogue, server-side grading)
  http.get(`${B}/ai/training/modules`, () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !(c as { features?: Record<string, boolean> }).features?.ask) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    return HttpResponse.json({ items: [
      { module_id: 'ask-basics', title_ar: 'أساسيات Ask', title_en: 'Ask basics', content_version: 1, data_source: 'simulation', simulation_badge_ar: 'بيانات تجريبية للتدريب — ليست بيانات إنتاج', simulation_badge_en: 'Simulation data for training — not production data', pass_score_percent: 50, quiz: [
        { question_id: 'q1', prompt_ar: 'على ماذا يجب أن تعتمد إجابة Ask؟', prompt_en: 'What must an Ask answer rely on?', options: [{ id: 'cited', labelAr: 'السجلات المقروءة مع الاستشهاد بها', labelEn: 'The records read, cited' }, { id: 'invented', labelAr: 'معلومات عامة غير موثقة', labelEn: 'Undocumented general knowledge' }] },
        { question_id: 'q2', prompt_ar: 'أي سجلات يقرأ Ask للمستخدم؟', prompt_en: 'Which records does Ask read for the caller?', options: [{ id: 'visible', labelAr: 'ما يحق له رؤيته فقط', labelEn: 'Only what the caller may see' }, { id: 'all', labelAr: 'كل السجلات دون استثناء', labelEn: 'Every record without exception' }] } ] },
      { module_id: 'ask-clarification', title_ar: 'التوضيح قبل التخمين', title_en: 'Clarification before guessing', content_version: 1, data_source: 'simulation', simulation_badge_ar: 'بيانات تجريبية للتدريب — ليست بيانات إنتاج', simulation_badge_en: 'Simulation data for training — not production data', pass_score_percent: 100, quiz: [
        { question_id: 'q1', prompt_ar: 'ماذا يفعل Ask عند غموض السؤال؟', prompt_en: 'What does Ask do when a question is ambiguous?', options: [{ id: 'clarify', labelAr: 'يطلب توضيحًا بخيارات', labelEn: 'Asks for clarification with options' }, { id: 'guess', labelAr: 'يخمن المقصود', labelEn: 'Guesses what was meant' }] } ] },
    ] });
  }),
  http.post(`${B}/ai/training/grade`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !(c as { features?: Record<string, boolean> }).features?.ask) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const b = (await request.json()) as { module_id: string; answers: Record<string, string> };
    const key: Record<string, { pass: number; correct: Record<string, string> }> = {
      'ask-basics': { pass: 50, correct: { q1: 'cited', q2: 'visible' } },
      'ask-clarification': { pass: 100, correct: { q1: 'clarify' } },
    };
    const m = key[b.module_id];
    if (!m) return problem(422, 'validation_failed', 'Unknown training module.');
    const total = Object.keys(m.correct).length;
    const correct = Object.entries(m.correct).filter(([q, a]) => b.answers?.[q] === a).length;
    const score = total === 0 ? 100 : Math.round((correct / total) * 100);
    const passed = score >= m.pass;
    return HttpResponse.json({ module_id: b.module_id, content_version: 1, answered: Object.keys(b.answers ?? {}).length, correct, score_percent: score, passed, completed_module_ids: passed ? [b.module_id] : [] });
  }),
  // ------------------------------------------------------------------ 0.15.9589: saved AI answers (owner only; the AI mode must be read_write)
  http.post(`${B}/ai/answers`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (aiConfig().access !== 'read_write') return problem(403, 'action_forbidden', 'AI write access is off.');
    const b = (await request.json()) as { title?: string; question?: string; answer?: string; sources?: { entity: string; id: string; display: string }[]; ai_call_id?: string | null };
    if (!b.title?.trim() || !b.question?.trim() || !b.answer?.trim()) return problem(422, 'validation_failed', 'The request is not valid.');
    const row = { id: `b2000000-0000-4000-8000-${String(savedAiAnswers.length + 1).padStart(12, '0')}`, title: b.title.trim(), question: b.question.trim(), answer: b.answer, sources: b.sources ?? [], ai_call_id: b.ai_call_id ?? null, created_at: new Date().toISOString() };
    savedAiAnswers.unshift(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/ai/answers`, () => {
    const g = guard(); if (g) return g;
    if (aiConfig().access !== 'read_write') return problem(403, 'action_forbidden', 'AI write access is off.');
    return HttpResponse.json({ total: savedAiAnswers.length, items: savedAiAnswers });
  }),
  http.delete(`${B}/ai/answers/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = savedAiAnswers.findIndex((x) => x.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    savedAiAnswers.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),
  // ------------------------------------------------------------------ 0.15.595: resource capacity planning (settings and the weekly plan). The mock plan puts 2 tasks per effort entry in week 2 of region 1.
  http.get(`${B}/settings/capacity-plan`, () => { const g = guard(); if (g) return g; const j = { ...capacityPlan(), can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/capacity-plan`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ skills?: { code: string; name_en: string; name_ar: string }[]; crews?: { id: string; region_id: number; name: string; size: number; skills: string[] }[]; efforts?: { task_code: string; skill: string; person_days: number }[]; days_per_week?: number; utilization_pct?: number; horizon_weeks?: number; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['skills', 'crews', 'efforts', 'days_per_week', 'utilization_pct', 'horizon_weeks', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const skills = Array.isArray(b.skills) ? b.skills : null, crews = Array.isArray(b.crews) ? b.crews : null, efforts = Array.isArray(b.efforts) ? b.efforts : null;
    if (!skills || skills.length > 30 || !skills.every((s) => /^[a-z0-9_]{2,30}$/.test(s.code) && s.name_en?.trim()) || new Set(skills.map((s) => s.code)).size !== skills.length) errs.push({ path: '/skills', code: 'invalid' });
    const codes = (skills ?? []).map((s) => s.code);
    if (!crews || crews.length > 200 || !crews.every((c) => c.id?.trim() && c.name?.trim() && c.region_id >= 1 && c.region_id <= 7 && c.size >= 1 && c.size <= 200 && c.skills.every((x) => codes.includes(x))) || new Set((crews ?? []).map((c) => c.id)).size !== crews.length) errs.push({ path: '/crews', code: 'invalid' });
    if (!efforts || efforts.length > 500 || !efforts.every((e) => e.task_code?.trim() && codes.includes(e.skill) && e.person_days > 0 && e.person_days <= 365) || new Set((efforts ?? []).map((e) => e.task_code)).size !== efforts.length) errs.push({ path: '/efforts', code: 'invalid' });
    if (!Number.isInteger(b.days_per_week) || b.days_per_week! < 1 || b.days_per_week! > 7) errs.push({ path: '/days_per_week', code: 'invalid' });
    if (!Number.isInteger(b.utilization_pct) || b.utilization_pct! < 10 || b.utilization_pct! > 100) errs.push({ path: '/utilization_pct', code: 'invalid' });
    if (!Number.isInteger(b.horizon_weeks) || b.horizon_weeks! < 1 || b.horizon_weeks! > 26) errs.push({ path: '/horizon_weeks', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, capacityPlan().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = capacityPlan();
    const nxt = { skills: skills!, crews: crews!, efforts: efforts!, days_per_week: b.days_per_week!, utilization_pct: b.utilization_pct!, horizon_weeks: b.horizon_weeks! };
    if (JSON.stringify(nxt) === JSON.stringify({ skills: cur.skills, crews: cur.crews, efforts: cur.efforts, days_per_week: cur.days_per_week, utilization_pct: cur.utilization_pct, horizon_weeks: cur.horizon_weeks }))
      return problem(409, 'invalid_transition', 'These are already the capacity planning settings.');
    const v = viewer()!;
    Object.assign(cur, { ...nxt, version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = { ...cur, can_edit: isAdmin() };
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ 0.15.9669 (migration 9669): PMO allocation settings. The PMO type is a setting; it gates no feature.
  http.get(`${B}/settings/pmo-allocation`, () => { const g = guard(); if (g) return g; const j = { ...pmoAllocSettings, can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/pmo-allocation`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ default_mode?: string; default_weekly_hours?: number; over_allocation_pct?: number; request_ttl_days?: number; simulation_weeks?: number; notify_decisions?: boolean; reallocation_enabled?: boolean; reallocation_go_live_weight?: number; reallocation_capacity_weight?: number; reallocation_min_score?: number; reallocation_horizon_weeks?: number; qualification_guard_enabled?: boolean; qualification_mode?: string; critical_skill_codes?: string[]; critical_skill_requirements?: { skill_code: string }[]; qualification_warn_days?: number; qualification_waiver_enabled?: boolean; qualification_waiver_max_days?: number; qualification_notify_enabled?: boolean; initiation_ai_draft_enabled?: boolean; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['default_mode', 'default_weekly_hours', 'over_allocation_pct', 'request_ttl_days', 'simulation_weeks', 'notify_decisions', 'reallocation_enabled', 'reallocation_go_live_weight', 'reallocation_capacity_weight', 'reallocation_min_score', 'reallocation_horizon_weeks', 'qualification_guard_enabled', 'qualification_warn_only', 'qualification_mode', 'qualification_min_levels', 'qualification_proof_required_skills', 'qualification_certificate_codes', 'critical_skill_codes', 'critical_skill_requirements', 'qualification_warn_days', 'qualification_waiver_enabled', 'qualification_waiver_max_days', 'qualification_notify_enabled', 'initiation_ai_draft_enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
        if (!['hours', 'percentages'].includes(b.default_mode ?? '')) errs.push({ path: '/default_mode', code: 'invalid' });
    if (!Number.isInteger(b.default_weekly_hours) || b.default_weekly_hours! < 1 || b.default_weekly_hours! > 168) errs.push({ path: '/default_weekly_hours', code: 'invalid' });
    if (!Number.isInteger(b.over_allocation_pct) || b.over_allocation_pct! < 50 || b.over_allocation_pct! > 200) errs.push({ path: '/over_allocation_pct', code: 'invalid' });
    if (!Number.isInteger(b.request_ttl_days) || b.request_ttl_days! < 1 || b.request_ttl_days! > 30) errs.push({ path: '/request_ttl_days', code: 'invalid' });
    if (!Number.isInteger(b.simulation_weeks) || b.simulation_weeks! < 1 || b.simulation_weeks! > 26) errs.push({ path: '/simulation_weeks', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_go_live_weight) || b.reallocation_go_live_weight! < 0 || b.reallocation_go_live_weight! > 100) errs.push({ path: '/reallocation_go_live_weight', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_capacity_weight) || b.reallocation_capacity_weight! < 0 || b.reallocation_capacity_weight! > 100) errs.push({ path: '/reallocation_capacity_weight', code: 'invalid' });
    if ((b.reallocation_go_live_weight ?? 0) + (b.reallocation_capacity_weight ?? 0) === 0) errs.push({ path: '/reallocation_capacity_weight', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_min_score) || b.reallocation_min_score! < 0 || b.reallocation_min_score! > 100) errs.push({ path: '/reallocation_min_score', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_horizon_weeks) || b.reallocation_horizon_weeks! < 1 || b.reallocation_horizon_weeks! > 26) errs.push({ path: '/reallocation_horizon_weeks', code: 'invalid' });
    if (b.critical_skill_codes !== undefined && (!Array.isArray(b.critical_skill_codes) || b.critical_skill_codes.some((c) => !/^[a-z0-9_]{2,30}$/.test(c)))) errs.push({ path: '/critical_skill_codes', code: 'invalid' });
    if (b.qualification_warn_days !== undefined && (!Number.isInteger(b.qualification_warn_days) || b.qualification_warn_days! < 0 || b.qualification_warn_days! > 365)) errs.push({ path: '/qualification_warn_days', code: 'invalid' });
    if (b.qualification_mode !== undefined && !['off', 'warn', 'block'].includes(b.qualification_mode)) errs.push({ path: '/qualification_mode', code: 'invalid' });
    if (b.critical_skill_requirements !== undefined && (!Array.isArray(b.critical_skill_requirements) || b.critical_skill_requirements.some((r) => !/^[a-z0-9_]{2,30}$/.test(r.skill_code ?? '')))) errs.push({ path: '/critical_skill_requirements', code: 'invalid' });
    if (b.qualification_waiver_max_days !== undefined && (!Number.isInteger(b.qualification_waiver_max_days) || b.qualification_waiver_max_days! < 1 || b.qualification_waiver_max_days! > 730)) errs.push({ path: '/qualification_waiver_max_days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, pmoAllocSettings.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const nxt = { default_mode: b.default_mode!, default_weekly_hours: b.default_weekly_hours!, over_allocation_pct: b.over_allocation_pct!, request_ttl_days: b.request_ttl_days!, simulation_weeks: b.simulation_weeks!, notify_decisions: b.notify_decisions ?? false, reallocation_enabled: b.reallocation_enabled ?? false, reallocation_go_live_weight: b.reallocation_go_live_weight!, reallocation_capacity_weight: b.reallocation_capacity_weight!, reallocation_min_score: b.reallocation_min_score!, reallocation_horizon_weeks: b.reallocation_horizon_weeks!, qualification_mode: b.qualification_mode ?? (b.qualification_guard_enabled !== undefined ? (b.qualification_guard_enabled ? 'block' : 'off') : pmoAllocSettings.qualification_mode), qualification_guard_enabled: (b.qualification_mode ?? (b.qualification_guard_enabled ? 'block' : pmoAllocSettings.qualification_mode)) !== 'off', critical_skill_codes: b.critical_skill_codes ?? pmoAllocSettings.critical_skill_codes, critical_skill_requirements: b.critical_skill_requirements ?? pmoAllocSettings.critical_skill_requirements, qualification_warn_days: b.qualification_warn_days ?? pmoAllocSettings.qualification_warn_days, qualification_waiver_enabled: b.qualification_waiver_enabled ?? pmoAllocSettings.qualification_waiver_enabled, qualification_waiver_max_days: b.qualification_waiver_max_days ?? pmoAllocSettings.qualification_waiver_max_days, qualification_notify_enabled: b.qualification_notify_enabled ?? pmoAllocSettings.qualification_notify_enabled, qualification_warn_only: (b as Record<string, unknown>).qualification_warn_only as boolean ?? (b.qualification_mode === 'warn'), qualification_min_levels: (b as Record<string, unknown>).qualification_min_levels as Record<string, string> ?? pmoAllocSettings.qualification_min_levels, qualification_proof_required_skills: (b as Record<string, unknown>).qualification_proof_required_skills as string[] ?? pmoAllocSettings.qualification_proof_required_skills, qualification_certificate_codes: (b as Record<string, unknown>).qualification_certificate_codes as Record<string, string> ?? pmoAllocSettings.qualification_certificate_codes, initiation_ai_draft_enabled: b.initiation_ai_draft_enabled ?? pmoAllocSettings.initiation_ai_draft_enabled };
    if (JSON.stringify(nxt) === JSON.stringify({ default_mode: pmoAllocSettings.default_mode, default_weekly_hours: pmoAllocSettings.default_weekly_hours, over_allocation_pct: pmoAllocSettings.over_allocation_pct, request_ttl_days: pmoAllocSettings.request_ttl_days, simulation_weeks: pmoAllocSettings.simulation_weeks, notify_decisions: pmoAllocSettings.notify_decisions, reallocation_enabled: pmoAllocSettings.reallocation_enabled, reallocation_go_live_weight: pmoAllocSettings.reallocation_go_live_weight, reallocation_capacity_weight: pmoAllocSettings.reallocation_capacity_weight, reallocation_min_score: pmoAllocSettings.reallocation_min_score, reallocation_horizon_weeks: pmoAllocSettings.reallocation_horizon_weeks, qualification_mode: pmoAllocSettings.qualification_mode, qualification_guard_enabled: pmoAllocSettings.qualification_guard_enabled, critical_skill_codes: pmoAllocSettings.critical_skill_codes, critical_skill_requirements: pmoAllocSettings.critical_skill_requirements, qualification_warn_days: pmoAllocSettings.qualification_warn_days, qualification_waiver_enabled: pmoAllocSettings.qualification_waiver_enabled, qualification_waiver_max_days: pmoAllocSettings.qualification_waiver_max_days, qualification_notify_enabled: pmoAllocSettings.qualification_notify_enabled, qualification_warn_only: pmoAllocSettings.qualification_warn_only, qualification_min_levels: pmoAllocSettings.qualification_min_levels, qualification_proof_required_skills: pmoAllocSettings.qualification_proof_required_skills, qualification_certificate_codes: pmoAllocSettings.qualification_certificate_codes, initiation_ai_draft_enabled: pmoAllocSettings.initiation_ai_draft_enabled }))
      return problem(409, 'invalid_transition', 'These are already the allocation settings.');
    const v = viewer()!;
    Object.assign(pmoAllocSettings, { ...nxt, version: pmoAllocSettings.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    return HttpResponse.json({ ...pmoAllocSettings, can_edit: isAdmin() }, tag(pmoAllocSettings.version));
  }),
  http.get(`${B}/capacity/plan`, ({ request }) => {
    const g = guard(); if (g) return g;
    const c = capacityPlan(), only = new URL(request.url).searchParams.get('region_id');
    const monday = new Date(`${tripoliToday()}T00:00:00Z`); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const weeks = Array.from({ length: c.horizon_weeks }, (_, i) => { const d = new Date(monday); d.setUTCDate(d.getUTCDate() + 7 * i); return d.toISOString().slice(0, 10); });
    const cell = (cap: number, dem: number) => {
      if (cap === 0 && dem === 0) return { capacity_days: 0, demand_days: 0, load_pct: null, status: 'none' as const };
      if (cap === 0) return { capacity_days: 0, demand_days: dem, load_pct: null, status: 'over' as const };
      const l = Math.round((dem / cap) * 100); return { capacity_days: cap, demand_days: dem, load_pct: l, status: l > 100 ? 'over' as const : l > 85 ? 'tight' as const : 'ok' as const };
    };
    const regionNames = ['', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'];
    const ids = [...new Set(c.crews.map((x) => x.region_id))].filter((id) => !only || String(id) === only).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    const regions = ids.map((id) => {
      const crews = c.crews.filter((x) => x.region_id === id);
      const cap = new Map<string, number>();
      for (const x of crews) for (const s of x.skills) cap.set(s, (cap.get(s) ?? 0) + (x.size * c.days_per_week * c.utilization_pct / 100) / x.skills.length);
      const dem = new Map<string, number>();
      if (id === 1) for (const e of c.efforts) dem.set(e.skill, (dem.get(e.skill) ?? 0) + 2 * e.person_days);
      const codes = [...new Set([...cap.keys(), ...dem.keys()])];
      return { region_id: id, code: regionNames[id] ?? String(id), name_en: regionNames[id] ?? String(id), name_ar: null, crews: crews.length, unestimated: weeks.map(() => 0),
        skills: codes.map((s) => { const k = c.skills.find((x) => x.code === s); return { skill: s, name_en: k?.name_en ?? s, name_ar: k?.name_ar ?? '', cells: weeks.map((_, i) => cell(cap.get(s) ?? 0, i === 1 ? dem.get(s) ?? 0 : 0)) }; }) };
    });
    return HttpResponse.json({ horizon_weeks: c.horizon_weeks, weeks, regions, undated_tasks: 0 });
  }),

  // ------------------------------------------------------------------ 0.15.1496: field forms (kinds, fill, list, signature)
  http.get(`${B}/settings/field-forms`, () => { const g = guard(); if (g) return g; const j = { ...fieldForms(), can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/field-forms`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ forms?: FieldFormsBody; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['forms', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (!Array.isArray(b.forms) || b.forms.length > 20 || !b.forms.every(formKindOk) || new Set(b.forms.map((f) => f.code)).size !== b.forms.length) errs.push({ path: '/forms', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, fieldForms().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = fieldForms();
    const forms = (b.forms ?? []).map((f) => (f.quality && !f.fields.some((x) => x.qc)
      ? { ...f, quality: { ...f.quality, enabled: false } } : f));
    if (JSON.stringify(forms) === JSON.stringify(cur.forms)) return problem(409, 'invalid_transition', 'These are already the field forms.');
    const v = viewer()!;
    Object.assign(cur, { forms, version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = { ...cur, can_edit: isAdmin() };
    return HttpResponse.json(j, tag(j.version));
  }),
  http.post(`${B}/sites/:id/field-forms`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ client_id?: string; form_code?: string; answers?: Record<string, unknown>; signature?: string | null; signer_name?: string | null; captured_at?: string; photos?: Record<string, string>; links?: FieldFormRow['links'] }>(request);
    const first = fieldFormRows().find((r) => r.client_id === b.client_id);
    if (first) return HttpResponse.json({ id: first.id, replayed: true, submitted_at: first.submitted_at }, { status: 201 });
    const kind = fieldForms().forms.find((f) => f.code === b.form_code && f.enabled) as QcKind | undefined;
    if (!kind || typeof b.client_id !== 'string' || !b.answers || typeof b.answers !== 'object') return fields({ path: '/form_code', code: 'unknown_form' });
    const errs: { path: string; code: string }[] = [];
    const known = (k: string) => kind.fields.some((f) => f.key === k || (f.qc && (k === `${f.key}__measurement` || k === `${f.key}__comment`)));
    for (const k of Object.keys(b.answers)) if (!known(k)) errs.push({ path: `/answers/${k}`, code: 'unknown_field' });
    for (const f of kind.fields) {
      const v = b.answers[f.key];
      const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
      if (f.type === 'check') {
        if (v !== undefined && typeof v !== 'boolean') errs.push({ path: `/answers/${f.key}`, code: 'invalid' });
        else if (f.qc ? (typeof v !== 'boolean' && !f.qc.optional) : f.required && v !== true) errs.push({ path: `/answers/${f.key}`, code: 'required' });
        if (f.qc && typeof v === 'boolean') {
          const mv = b.answers[`${f.key}__measurement`];
          if (mv !== undefined && mv !== null && (typeof mv !== 'number' || !Number.isFinite(mv))) errs.push({ path: `/answers/${f.key}__measurement`, code: 'invalid' });
          else if (f.qc.measurement?.required && typeof mv !== 'number') errs.push({ path: `/answers/${f.key}__measurement`, code: 'required' });
          const cv = b.answers[`${f.key}__comment`];
          if (cv !== undefined && cv !== null && (typeof cv !== 'string' || cv.length > 1000)) errs.push({ path: `/answers/${f.key}__comment`, code: 'invalid' });
          else if (qcFailed(f, b.answers) && f.qc.comment_required_on_fail !== false && !(typeof cv === 'string' && cv.trim())) errs.push({ path: `/answers/${f.key}__comment`, code: 'required' });
        }
        continue;
      }
      if (empty) { if (f.required) errs.push({ path: `/answers/${f.key}`, code: 'required' }); continue; }
      if ((f.type === 'number' && typeof v !== 'number') || (f.type === 'yesno' && typeof v !== 'boolean') || (f.type === 'choice' && !f.options.includes(String(v)))) errs.push({ path: `/answers/${f.key}`, code: 'invalid' });
    }
    if (kind.fields.some((f) => f.qc)) {
      const q = qcQuality(kind);
      if (q.enabled === false) errs.push({ path: '/form_code', code: 'qc_disabled' });
      const links = b.links ?? {};
      const uuidRe = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
      if (q.require_task && !links.task_id) errs.push({ path: '/links/task_id', code: 'qc_task_required' });
      if (q.require_work_order && !(links.work_order_ref ?? '').trim()) errs.push({ path: '/links/work_order_ref', code: 'qc_work_order_required' });
      if (q.require_acceptance && !links.acceptance_record_id) errs.push({ path: '/links/acceptance_record_id', code: 'qc_acceptance_required' });
      for (const k of ['task_id', 'acceptance_record_id', 'rework_of_submission_id'] as const) {
        if (links[k] && !uuidRe.test(links[k]!)) errs.push({ path: `/links/${k}`, code: 'invalid' });
      }
    }
    const photos = b.photos ?? {};
    for (const k of Object.keys(photos)) { const it = kind.fields.find((f) => f.key === k && f.type === 'check' && (f.photo ?? 'none') !== 'none'); if (!it || !photos[k]!.startsWith('data:image/jpeg;base64,')) errs.push({ path: `/photos/${k}`, code: 'invalid' }); }
    for (const f of kind.fields) if (f.type === 'check' && f.photo === 'required' && b.answers[f.key] === true && !photos[f.key]) errs.push({ path: `/photos/${f.key}`, code: 'required' });
    // An answered point needs its photo, pass or fail; an optional point
    // left unanswered needs neither an answer nor a photo.
    for (const f of kind.fields) if (f.qc && typeof b.answers[f.key] === 'boolean' && !photos[f.key] && !errs.some((e) => e.path === `/photos/${f.key}`)) errs.push({ path: `/photos/${f.key}`, code: 'required' });
    if (kind.signature && (!b.signature || !b.signer_name)) errs.push({ path: '/signature', code: 'required' });
    if (!kind.signature && b.signature) errs.push({ path: '/signature', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const v = viewer()!;
    const row: FieldFormRow = { id: crypto.randomUUID(), client_id: b.client_id, site_id: String(params.id), form_code: kind.code, answers: b.answers, signature: b.signature ?? null, photos, signer_name: b.signer_name ?? null,
      captured_at: b.captured_at ?? new Date().toISOString(), submitted_at: new Date().toISOString(), submitted_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id },
      links: b.links ?? {} };
    row.qc_points = buildQcPoints(kind, row);
    fieldFormRows().push(row); save();
    return HttpResponse.json({ id: row.id, replayed: false, submitted_at: row.submitted_at,
      qc_points: row.qc_points.length, qc_failed: row.qc_points.filter((x) => x.result === 'fail').length,
      snags_created: 0, ncrs_created: 0 }, { status: 201 });
  }),
  http.get(`${B}/sites/:id/field-forms`, ({ params }) => {
    const g = guard(); if (g) return g;
    const items = fieldFormRows().filter((r) => r.site_id === String(params.id)).sort((a, b) => (a.submitted_at < b.submitted_at ? 1 : -1))
      .map((r) => ({ id: r.id, form_code: r.form_code, answers: r.answers, signed: r.signature !== null, photo_keys: Object.keys(r.photos ?? {}).sort((a, b) => a.localeCompare(b)), signer_name: r.signer_name, captured_at: r.captured_at, submitted_at: r.submitted_at, submitted_by: r.submitted_by }));
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/field-forms/:id/photos/:key`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === params.id);
    const img = r?.photos?.[String(params.key)];
    return img ? HttpResponse.json({ photo: img }) : problem(404, 'not_found', 'Not found');
  }),
  http.get(`${B}/field-forms/:id/qc`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    if (!r) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json(qcStateOf(r));
  }),
  http.post(`${B}/field-forms/:id/qc-decision`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ field_key?: string; decision?: string; note?: string | null; snag_id?: string | null; ncr_record_id?: string | null }>(request);
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    if (!r) return problem(404, 'not_found', 'Not found');
    const point = qcPointsOf(r).find((x) => x.key === b.field_key);
    if (!point) return fields({ path: '/field_key', code: 'unknown_field' });
    if (!['approve', 'reject', 'rework'].includes(b.decision ?? '')) return fields({ path: '/decision', code: 'invalid' });
    if (point.status !== 'pending') return problem(409, 'invalid_transition', 'A decided control point is not decided again');
    if ((b.decision === 'reject' || b.decision === 'rework') && !(b.note ?? '').trim()) return fields({ path: '/note', code: 'qc_rejection_note_required' });
    if (b.decision === 'approve' && point.result === 'fail') return problem(409, 'invalid_transition', 'A failed control point is never approved');
    const kind = fieldForms().forms.find((f) => f.code === r.form_code) as QcKind | undefined;
    const me = uid(viewer()?.employee_id ?? '9999');
    if ((qcQuality(kind).independent_approver !== false || point.severity === 'critical') && me === r.submitted_by?.id) {
      return problem(403, 'self_approval_forbidden', 'The executor of a control point does not approve it');
    }
    if (b.snag_id && point.snag_id && b.snag_id !== point.snag_id) return fields({ path: '/snag_id', code: 'qc_followup_already_created' });
    if (b.ncr_record_id && point.ncr_record_id && b.ncr_record_id !== point.ncr_record_id) return fields({ path: '/ncr_record_id', code: 'qc_followup_already_created' });
    point.status = b.decision === 'approve' ? 'approved' : b.decision === 'rework' ? 'rework' : 'rejected';
    point.decided_by = me;
    point.decided_at = new Date().toISOString();
    point.decision_note = (b.note ?? '').trim() || null;
    if (b.snag_id) point.snag_id = b.snag_id;
    if (b.ncr_record_id) point.ncr_record_id = b.ncr_record_id;
    save();
    return HttpResponse.json(qcStateOf(r), { status: 201 });
  }),
  http.get(`${B}/sites/:id/field-forms/qc-report`, ({ params }) => {
    const g = guard(); if (g) return g;
    const rows = fieldFormRows().filter((r) => r.site_id === String(params.id));
    const points = rows.flatMap((r) => {
      const kind = fieldForms().forms.find((f) => f.code === r.form_code) as QcKind | undefined;
      const sla = typeof qcQuality(kind).decision_sla_days === 'number' ? qcQuality(kind).decision_sla_days as number : 3;
      return qcPointsOf(r).map((x) => {
        const ageDays = Math.floor((Date.now() - Date.parse(x.submitted_at)) / 86400000);
        return { ...x, sla_days: sla, overdue: x.status === 'pending' && ageDays > sla, overdue_days: x.status === 'pending' ? Math.max(0, ageDays - sla) : 0 };
      });
    });
    const by = (fn: (x: FieldFormQcPointRec) => boolean) => points.filter(fn).length;
    const seen = by((x) => x.result !== 'skipped');
    return HttpResponse.json({
      site_id: String(params.id), total: points.length,
      kcp: by((x) => x.kind === 'kcp'), smart_qc: by((x) => x.kind === 'smart_qc'),
      pass: by((x) => x.result === 'pass'), fail: by((x) => x.result === 'fail'),
      pending: by((x) => x.status === 'pending'), approved: by((x) => x.status === 'approved'),
      rejected: by((x) => x.status === 'rejected'), rework: by((x) => x.status === 'rework'),
      skipped: by((x) => x.status === 'skipped'),
      critical_failed: by((x) => x.severity === 'critical' && x.result === 'fail'),
      blocking_open: by((x) => x.blocking && x.status !== 'approved' && x.status !== 'skipped' && x.result !== 'skipped'),
      overdue_pending: points.filter((x) => x.overdue).length,
      snags_created: by((x) => !!x.snag_id), ncrs_created: by((x) => !!x.ncr_record_id),
      pass_rate: seen ? Math.round((by((x) => x.result === 'pass') / seen) * 1000) / 10 : null,
      points,
    });
  }),
  http.post(`${B}/field-forms/:id/qc-ai-draft`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    if (!r) return problem(404, 'not_found', 'Not found');
    const kind = fieldForms().forms.find((f) => f.code === r.form_code) as QcKind | undefined;
    if (qcQuality(kind).ai_draft_enabled !== true) return fields({ path: '/ai', code: 'qc_ai_draft_disabled' });
    const failed = qcPointsOf(r).filter((x) => x.result === 'fail');
    const text = failed.length
      ? `Draft quality summary (not a decision): ${failed.length} control point(s) failed.\n${failed.map((x) => `- ${x.key} (${x.kind}, ${x.severity}): failed, photo evidence attached, follow-up and independent decision required.`).join('\n')}`
      : 'Draft quality summary (not a decision): all control points passed; independent approval is still required.';
    return HttpResponse.json({ draft: true, text }, { status: 201 });
  }),
  http.get(`${B}/field-forms/:id/signature`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    return r?.signature ? HttpResponse.json({ signature: r.signature }) : problem(404, 'not_found', 'Not found');
  }),

  // ------------------------------------------------------------------ 0.15.97: Settings, Screens, Login page (the sign-in page settings); the public door answers only what the page renders
  http.get(`${B}/settings/login-page/public`, () => HttpResponse.json(loginPagePublic(), { headers: { 'Cache-Control': 'public, max-age=30' } })),
  http.get(`${B}/settings/login-page`, () => { const g = guard(); if (g) return g; const j = loginPageView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/login-page`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ announcement_en?: unknown; announcement_ar?: unknown; announcement_kind?: unknown; animation?: unknown; default_locale?: unknown; support_links?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['announcement_en', 'announcement_ar', 'announcement_kind', 'animation', 'default_locale', 'support_links', 'reason', ...CARD_FIELDS].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.announcement_en !== 'string' || b.announcement_en.trim().length > 280) errs.push({ path: '/announcement_en', code: 'invalid' });
    if (typeof b.announcement_ar !== 'string' || b.announcement_ar.trim().length > 280) errs.push({ path: '/announcement_ar', code: 'invalid' });
    if (b.announcement_kind !== 'info' && b.announcement_kind !== 'maintenance') errs.push({ path: '/announcement_kind', code: 'invalid' });
    if (typeof b.animation !== 'boolean') errs.push({ path: '/animation', code: 'invalid' });
    if (b.default_locale !== null && b.default_locale !== 'en' && b.default_locale !== 'ar') errs.push({ path: '/default_locale', code: 'invalid' });
    const links = Array.isArray(b.support_links) ? b.support_links : null;
    const linkOk = (l: unknown): l is { label_en: string; label_ar: string; url: string } =>
      !!l && typeof l === 'object' && Object.keys(l as object).every((k) => ['label_en', 'label_ar', 'url'].includes(k)) &&
      typeof (l as { label_en?: unknown }).label_en === 'string' && ((l as { label_en: string }).label_en.trim().length >= 1) && (l as { label_en: string }).label_en.trim().length <= 60 &&
      typeof (l as { label_ar?: unknown }).label_ar === 'string' && (l as { label_ar: string }).label_ar.trim().length <= 60 &&
      typeof (l as { url?: unknown }).url === 'string' && /^(https?:\/\/|mailto:)/i.test((l as { url: string }).url.trim()) && (l as { url: string }).url.trim().length <= 300;
    if (!links || links.length > 5 || !links.every(linkOk)) errs.push({ path: '/support_links', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    for (const k of ['show_remember', 'show_language_switch', 'show_theme_switch', 'show_help']) if (k in b && typeof b[k] !== 'boolean') errs.push({ path: `/${k}`, code: 'invalid' });
    for (const k of ['panel_bullets_en', 'panel_bullets_ar']) if (k in b && (!Array.isArray(b[k]) || (b[k] as unknown[]).length > 4 || !(b[k] as unknown[]).every((x) => typeof x === 'string' && x.trim().length >= 1 && x.trim().length <= 100))) errs.push({ path: `/${k}`, code: 'invalid' });
    if ('bg_interval_s' in b && (!Number.isInteger(b.bg_interval_s) || (b.bg_interval_s as number) < 3 || (b.bg_interval_s as number) > 60)) errs.push({ path: '/bg_interval_s', code: 'invalid' });
    if ('overlay_opacity' in b && (!Number.isInteger(b.overlay_opacity) || (b.overlay_opacity as number) < 0 || (b.overlay_opacity as number) > 80)) errs.push({ path: '/overlay_opacity', code: 'invalid' });
    if ('frozen_contact_url' in b && (typeof b.frozen_contact_url !== 'string' || (b.frozen_contact_url.trim() !== '' && !/^(https?:\/\/|mailto:)/i.test(b.frozen_contact_url.trim())))) errs.push({ path: '/frozen_contact_url', code: 'invalid' });
    for (const [k, max] of [['welcome_title_en', 80], ['welcome_title_ar', 80], ['welcome_subtitle_en', 160], ['welcome_subtitle_ar', 160]] as const) if (k in b && (typeof b[k] !== 'string' || (b[k] as string).trim().length > max)) errs.push({ path: `/${k}`, code: 'invalid' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, loginPage().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const nxt = {
      announcement_en: (b.announcement_en as string).trim(), announcement_ar: (b.announcement_ar as string).trim(),
      announcement_kind: b.announcement_kind as 'info' | 'maintenance', animation: b.animation as boolean,
      default_locale: b.default_locale as 'en' | 'ar' | null,
      support_links: (links ?? []).map((l) => ({ label_en: l.label_en.trim(), label_ar: l.label_ar.trim(), url: l.url.trim() })),
      ...Object.fromEntries(CARD_FIELDS.map((k) => [k, k in b ? (typeof b[k] === 'string' ? (b[k] as string).trim() : b[k]) : loginPage()[k]])),
    };
    const cur = loginPage();
    if (JSON.stringify(nxt) === JSON.stringify({ announcement_en: cur.announcement_en, announcement_ar: cur.announcement_ar, announcement_kind: cur.announcement_kind, animation: cur.animation, default_locale: cur.default_locale, support_links: cur.support_links, ...Object.fromEntries(CARD_FIELDS.map((k) => [k, cur[k]])) }))
      return problem(409, 'invalid_transition', 'These are already the login page settings.');
    const v = viewer()!;
    Object.assign(cur, { ...nxt, version: cur.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = loginPageView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // 0828: background images (slots 1 to 6) of the sign-in page
  http.put(`${B}/settings/login-page/background/:slot`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const slot = Number(params.slot); if (!Number.isInteger(slot) || slot < 1 || slot > 6) return problem(404, 'not_found', 'Not found');
    const form = await request.formData();
    const file = form.get('file') as { arrayBuffer?: () => Promise<ArrayBuffer>; type?: string; size?: number } | null;
    const reason = String(form.get('reason') ?? '');
    const errs: { path: string; code: string }[] = [];
    if (!file || typeof file.arrayBuffer !== 'function' || !file.size) errs.push({ path: '/file', code: 'required' });
    else if (!['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'].includes(String(file.type)) || file.size > 262144) errs.push({ path: '/file', code: 'invalid' });
    if (reason.trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    putUiAssetBytes(`login_bg_${slot}`, String(file!.type), new Uint8Array(await file!.arrayBuffer!()));
    const slots = loginBgSlots(); const old = slots.find((s) => s.slot === slot);
    const item = { slot, version: (old?.version ?? 0) + 1, mime: String(file!.type), enabled: true };
    slots.splice(0, slots.length, ...[...slots.filter((s) => s.slot !== slot), item].sort((a, b) => a.slot - b.slot));
    const c = loginPage(); c.version += 1; save();
    const j = loginPageView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.patch(`${B}/settings/login-page/background/:slot`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string }>(request);
    const old = loginBgSlots().find((s) => s.slot === Number(params.slot));
    if (!old) return problem(404, 'not_found', 'Not found');
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    old.enabled = b.enabled; loginPage().version += 1; save();
    const j = loginPageView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.190: admin lock keys (block public sharing, disable export), both off by default
  http.get(`${B}/settings/signin-block/public`, () => HttpResponse.json({ enabled: sblock.enabled, text_en: sblock.text_en, text_ar: sblock.text_ar })),
  http.get(`${B}/settings/signin-block`, () => { const g = needAdmin(); if (g) return g; const j = sblockView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/signin-block`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; text_en?: unknown; text_ar?: unknown; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.text_en !== 'string' || b.text_en.length > 200) errs.push({ path: '/text_en', code: 'required' });
    if (typeof b.text_ar !== 'string' || b.text_ar.length > 200) errs.push({ path: '/text_ar', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, sblock.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (b.enabled === sblock.enabled && b.text_en === sblock.text_en && b.text_ar === sblock.text_ar) return problem(409, 'invalid_transition', 'This is already the sign-in block in force.');
    const v = viewer()!;
    Object.assign(sblock, { enabled: b.enabled as boolean, text_en: (b.text_en as string).trim(), text_ar: (b.text_ar as string).trim(), version: sblock.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = sblockView();
    return HttpResponse.json(j, tag(j.version));
  }),
  /** 0.15.899 (N-092): access transparency, in memory; the who-viewed types start empty. */
  http.get(`${B}/settings/access-explanation`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const userId = u.searchParams.get('user_id') ?? ''; const mod = u.searchParams.get('module') ?? ''; const act = u.searchParams.get('action') ?? '';
    const me = viewer()!;
    const self = userId === uid(me.employee_id ?? '9999');
    if (!self && !isAdmin()) return problem(403, 'action_forbidden', 'Only a System Admin explains someone else\'s access.');
    const allowed = mod === 'sites' && act === 'view';
    return HttpResponse.json({ user: { id: userId, display_name: self ? me.name : 'Mona Fathi', employee_id: '1001' }, module: mod, action: act, allowed,
      sources: allowed ? [{ source: 'assignment', role: 'project_manager', role_name: 'Project Manager', profiles: ['Site management'], grants: ['sites'], regions: '*' }] : [] });
  }),
  http.get(`${B}/settings/access-review`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const mod = new URL(request.url).searchParams.get('module') ?? '';
    return HttpResponse.json({ module: mod, users: [
      { user: { id: '7e7f7c4f-25f2-4c9f-b98a-4cf0f3f1cc7c', display_name: 'Samir Ali', employee_id: '1003' }, system_admin: true, actions: ['view', 'create', 'edit', 'delete', 'approve', 'export', 'import', 'download_documents', 'view_audit', 'administer'] },
      { user: { id: '2b6a6a6c-3d2c-4f0e-9b6c-0d2f0c9b0d11', display_name: 'Mona Fathi', employee_id: '1001' }, system_admin: false, actions: ['view', 'edit'] },
    ] });
  }),
  http.get(`${B}/settings/view-log-settings`, () => { const g = needAdmin(); if (g) return g; const j = viewLogView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/view-log-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ entity_types?: string[]; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!Array.isArray(b.entity_types)) errs.push({ path: '/entity_types', code: 'required' });
    else if (b.entity_types.some((e) => !['staff', 'site', 'audit'].includes(e))) errs.push({ path: '/entity_types', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, viewLog.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const next = [...new Set(b.entity_types)].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (JSON.stringify(next) === JSON.stringify([...viewLog.entity_types].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)))) return problem(409, 'invalid_transition', 'This is already the who-viewed log setting in force.');
    const v = viewer()!;
    Object.assign(viewLog, { entity_types: next, version: viewLog.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = viewLogView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/view-log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ rows: [], entity_types: viewLog.entity_types });
  }),
  http.get(`${B}/settings/security-pages-access`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ may_view: true }); }),
  http.get(`${B}/settings/security-role-access`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(secPagesView(), tag(secPages.version)); }),
  http.put(`${B}/settings/security-role-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ allowed_role_ids?: unknown; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!Array.isArray(b.allowed_role_ids)) errs.push({ path: '/allowed_role_ids', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, secPages.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const ids = (b.allowed_role_ids as string[]).slice().sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (ids.join(',') === secPages.allowed.slice().sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',')) return problem(409, 'invalid_transition', 'These are already the security page roles in force.');
    secPages.allowed = ids; secPages.version += 1; secPages.updated_at = new Date().toISOString();
    const v = viewer()!;
    secPagesBy = { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id };
    return HttpResponse.json(secPagesView(), tag(secPages.version));
  }),
  // ------------------------------------------------------------------ 0.15.3822: the warehouse lots option, off by default
  http.get(`${B}/settings/warehouse-lots`, () => { const g = guard(); if (g) return g; const j = whLotsView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/warehouse-lots`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, whLots.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (whLots.enabled === b.enabled) return problem(409, 'invalid_transition', 'This is already the option in force.');
    const v = viewer()!;
    Object.assign(whLots, { enabled: b.enabled, version: whLots.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = whLotsView();
    return HttpResponse.json(j, tag(j.version));
  }),

  http.get(`${B}/settings/security-locks`, () => { const g = guard(); if (g) return g; const j = locksView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/security-locks`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ block_public_sharing?: unknown; disable_export?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['block_public_sharing', 'disable_export', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.block_public_sharing !== 'boolean') errs.push({ path: '/block_public_sharing', code: 'required' });
    if (typeof b.disable_export !== 'boolean') errs.push({ path: '/disable_export', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, locks.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (locks.block_public_sharing === b.block_public_sharing && locks.disable_export === b.disable_export) return problem(409, 'invalid_transition', 'These are already the lock keys in force.');
    const v = viewer()!;
    Object.assign(locks, { block_public_sharing: b.block_public_sharing, disable_export: b.disable_export, version: locks.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = locksView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.901 (migration 0901): inbound mail staged as review drafts (off by default)
  http.get(`${B}/settings/email-in-settings`, () => { const g = needAdmin(); if (g) return g; const j = emailInView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/email-in-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; token?: unknown; allowlist?: unknown; require_auth_results?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'token', 'allowlist', 'require_auth_results', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.token !== null && typeof b.token !== 'string') errs.push({ path: '/token', code: 'invalid' });
    if (!Array.isArray(b.allowlist) || b.allowlist.some((x) => typeof x !== 'string' || !(/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(x.trim().toLowerCase()) || /^@[^@\s.]+(?:\.[^@\s.]+)+$/.test(x.trim().toLowerCase())))) errs.push({ path: '/allowlist', code: 'invalid' });
    if (typeof b.require_auth_results !== 'boolean') errs.push({ path: '/require_auth_results', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, emailIn.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const token = b.token === null || b.token === undefined ? emailIn.token : (b.token as string).trim();
    if (b.enabled && token.length < 16) return fields({ path: '/token', code: 'invalid' });
    const list = [...new Set((b.allowlist as string[]).map((x) => x.trim().toLowerCase()).filter(Boolean))].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (emailIn.enabled === b.enabled && emailIn.token === token && JSON.stringify(emailIn.allowlist) === JSON.stringify(list) && emailIn.require_auth_results === b.require_auth_results)
      return problem(409, 'invalid_transition', 'This is already the inbound-mail setting in force.');
    const v = viewer()!;
    Object.assign(emailIn, { enabled: b.enabled, token, allowlist: list, require_auth_results: b.require_auth_results, version: emailIn.version + 1,
      updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = emailInView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/email-in-drafts`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const st = new URL(request.url).searchParams.get('status');
    if (st !== null && !['pending', 'converted', 'discarded'].includes(st)) return fields({ path: '/status', code: 'invalid' });
    const items = emailInDrafts.filter((d) => st === null || d.status === st);
    return HttpResponse.json({ pending_count: emailInDrafts.filter((d) => d.status === 'pending').length, items });
  }),
  http.post(`${B}/settings/email-in-drafts/:id/review`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ action?: unknown; note?: string; record_id?: unknown }>(request);
    const d = emailInDrafts.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'No inbound-mail draft with this id.');
    if (b.action !== 'converted' && b.action !== 'discarded') return fields({ path: '/action', code: 'invalid' });
    if ((b.note ?? '').trim().length < 3) return fields({ path: '/note', code: 'required' });
    if (d.status !== 'pending') return problem(409, 'invalid_transition', 'This draft is already reviewed.');
    const v = viewer()!;
    Object.assign(d, { status: b.action, review: { at: new Date().toISOString(), by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id }, note: (b.note ?? '').trim(), record_id: b.action === 'converted' ? (b.record_id as string | null ?? null) : null } });
    return HttpResponse.json({ id: d.id, status: d.status });
  }),

  // ------------------------------------------------------------------ 0.15.193: download lock categories (all off by default)
  http.get(`${B}/settings/download-locks`, () => { const g = guard(); if (g) return g; const j = dlocksView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/download-locks`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const KEYS = ['templates', 'uploaded_files', 'generated_documents'] as const;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => ![...KEYS, 'reason'].includes(k as never)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    for (const k of KEYS) if (typeof b[k] !== 'boolean') errs.push({ path: `/${k}`, code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, dlocks.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (KEYS.every((k) => dlocks[k] === b[k])) return problem(409, 'invalid_transition', 'These are already the download locks in force.');
    const v = viewer()!;
    Object.assign(dlocks, { templates: b.templates, uploaded_files: b.uploaded_files, generated_documents: b.generated_documents, version: dlocks.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = dlocksView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.192: new-device email code (System Admin only)
  http.get(`${B}/settings/new-device-code`, () => { const g = needAdmin(); if (g) return g; const j = newDeviceView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/new-device-code`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; code_minutes?: unknown; include_admins?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'code_minutes', 'include_admins', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.include_admins !== 'boolean') errs.push({ path: '/include_admins', code: 'required' });
    if (typeof b.code_minutes !== 'number' || !Number.isInteger(b.code_minutes) || b.code_minutes < 5 || b.code_minutes > 30) errs.push({ path: '/code_minutes', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, newDeviceState.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (newDeviceState.enabled === b.enabled && newDeviceState.code_minutes === b.code_minutes && newDeviceState.include_admins === b.include_admins) return problem(409, 'invalid_transition', 'These are already the new-device settings.');
    const v = viewer()!;
    Object.assign(newDeviceState, { enabled: b.enabled, code_minutes: b.code_minutes, include_admins: b.include_admins, version: newDeviceState.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = newDeviceView();
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ 0.15.194: passkeys (setting: System Admin only; own passkeys: any signed-in person with two-step on)
  http.get(`${B}/settings/passkeys`, () => { const g = needAdmin(); if (g) return g; const j = passkeyView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/passkeys`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, passkeyState.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (b.enabled && !passkeyState.ready) return problem(409, 'invalid_transition', 'The workspace web address is not set.');
    if (passkeyState.enabled === b.enabled) return problem(409, 'invalid_transition', 'This is already the passkey setting.');
    const v = viewer()!;
    Object.assign(passkeyState, { enabled: b.enabled, version: passkeyState.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = passkeyView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/me/passkeys`, () => {
    const g = guard(); if (g) return g;
    const k = db().session!.account;
    return HttpResponse.json({ enabled: passkeyState.enabled, ready: passkeyState.ready, can_add: !!cred(k)?.tf?.on, items: (passkeyState.items[k] ?? []).map(passkeyDto) });
  }),
  http.post(`${B}/me/passkeys/register/options`, () => {
    const g = guard(); if (g) return g;
    const k = db().session!.account;
    if (!passkeyState.enabled || !passkeyState.ready) return problem(409, 'invalid_transition', 'Passkeys are not turned on.');
    if (!cred(k)?.tf?.on) return problem(409, 'invalid_transition', 'Turn on two-step verification first.');
    if (!stepUpValid()) return stepUp();
    return HttpResponse.json({ challenge: 'AAAA', rp: { id: 'localhost', name: 'GSDN' }, user: { id: 'AAAA', name: 'user', displayName: 'user' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], excludeCredentials: [] });
  }),
  http.post(`${B}/me/passkeys/register/verify`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const k = db().session!.account;
    const b = await body<{ label?: string; response?: { id?: string } }>(request);
    if (!stepUpValid()) return stepUp();
    if (typeof b.label !== 'string' || !b.label.trim() || typeof b.response?.id !== 'string') return fields({ path: '/label', code: 'required' });
    const row: MockPasskey = { id: uid(`pk${Date.now()}`), credential_id: b.response.id, label: b.label.trim(), created_at: new Date().toISOString(), last_used_at: null, device_type: 'multiDevice', backed_up: true };
    (passkeyState.items[k] ??= []).push(row);
    return HttpResponse.json(passkeyDto(row));
  }),
  http.delete(`${B}/me/passkeys/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const list = passkeyState.items[db().session!.account] ?? [];
    const i = list.findIndex((x) => x.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    list.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/users/:id/passkeys/revoke`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const u = db().admin.users.find((x) => (x.local ? x.local.id : uid(x.employee_id)) === params.id);
    if (!u) return problem(404, 'not_found', 'Not found');
    const key = accountKeyOf(u);
    const n = (passkeyState.items[key] ?? []).length;
    delete passkeyState.items[key];
    return HttpResponse.json({ revoked: n });
  }),
  http.post(`${B}/settings/new-device-code/bypass`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ user_id?: unknown; minutes?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.user_id !== 'string' || b.user_id.length < 8) errs.push({ path: '/user_id', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    const mins = typeof b.minutes === 'number' ? b.minutes : 30;
    return HttpResponse.json({ until: new Date(Date.now() + mins * 60_000).toISOString() });
  }),
  // ------------------------------------------------------------------ 0.15.191: support access (System Admin only)
  http.get(`${B}/settings/support-access`, () => { const g = needAdmin(); if (g) return g; const j = supportView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/support-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; max_hours?: unknown; default_hours?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'max_hours', 'default_hours', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const okH = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 168;
    if (!okH(b.max_hours)) errs.push({ path: '/max_hours', code: 'invalid' });
    if (!okH(b.default_hours) || (okH(b.max_hours) && b.default_hours > b.max_hours)) errs.push({ path: '/default_hours', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, support.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (support.enabled === b.enabled && support.max_hours === b.max_hours && support.default_hours === b.default_hours) return problem(409, 'invalid_transition', 'These are already the support access settings.');
    const v = viewer()!;
    Object.assign(support, { enabled: b.enabled, max_hours: b.max_hours, default_hours: b.default_hours, version: support.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = supportView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/support-access`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [...supportGrants].reverse().map(supportDto) }); }),
  http.post(`${B}/support-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ to_user_id?: unknown; rights?: unknown; hours?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['to_user_id', 'rights', 'hours', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.to_user_id !== 'string' || b.to_user_id.length < 8) errs.push({ path: '/to_user_id', code: 'invalid' });
    if (!Array.isArray(b.rights) || b.rights.length === 0 || !b.rights.every((r) => SUPPORT_RIGHTS.includes(r as string))) errs.push({ path: '/rights', code: 'not_allowed' });
    const hours = b.hours === undefined ? support.default_hours : b.hours;
    if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > support.max_hours) errs.push({ path: '/hours', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    if (!support.enabled) return problem(409, 'invalid_transition', 'Support access is switched off.');
    const v = viewer()!;
    const me = { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id };
    const now = new Date();
    const row: SupportGrant = { id: `sg-${supportGrants.length + 1}-${now.getTime()}`, to: { id: b.to_user_id as string, display_name: 'Support user', employee_id: null }, from: me, rights: b.rights as string[],
      valid_from: now.toISOString(), valid_to: new Date(now.getTime() + (hours as number) * 3_600_000).toISOString(), revoked: false, revoked_at: null, reason: `[support-access] ${(b.reason as string).trim()}` };
    supportGrants.push(row);
    return HttpResponse.json(supportDto(row), { status: 201 });
  }),
  http.post(`${B}/support-access/revoke-all`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    let n = 0;
    for (const r of supportGrants) if (!r.revoked && new Date(r.valid_to) > new Date()) { r.revoked = true; r.revoked_at = new Date().toISOString(); n += 1; }
    return HttpResponse.json({ revoked: n });
  }),
  http.post(`${B}/support-access/:id/revoke`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const r = supportGrants.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'No such support grant');
    if (r.revoked) return problem(409, 'invalid_transition', 'The support grant is already revoked.');
    r.revoked = true; r.revoked_at = new Date().toISOString();
    return HttpResponse.json(supportDto(r));
  }),

  // ------------------------------------------------------------------ 0.15.730: guest access (System Admin only)
  http.get(`${B}/settings/guest-access`, () => { const g = needAdmin(); if (g) return g; const j = guestView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/guest-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; max_days?: unknown; default_days?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'max_days', 'default_days', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const okD = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 365;
    if (!okD(b.max_days)) errs.push({ path: '/max_days', code: 'invalid' });
    if (!okD(b.default_days) || (okD(b.max_days) && b.default_days > b.max_days)) errs.push({ path: '/default_days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, guestCfg.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    Object.assign(guestCfg, { enabled: b.enabled, max_days: b.max_days, default_days: b.default_days, version: guestCfg.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = guestView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/guests`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [...guestRows].reverse().map(guestDto) }); }),
  http.post(`${B}/guests`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ email?: unknown; display_name?: unknown; regions?: unknown; modules?: unknown; days?: unknown; note?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['email', 'display_name', 'regions', 'modules', 'days', 'note', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.email !== 'string' || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(b.email)) errs.push({ path: '/email', code: 'invalid' });
    if (typeof b.display_name !== 'string' || !b.display_name.trim()) errs.push({ path: '/display_name', code: 'required' });
    if (!Array.isArray(b.regions) || b.regions.length === 0) errs.push({ path: '/regions', code: 'invalid' });
    if (!Array.isArray(b.modules) || b.modules.length === 0 || !b.modules.every((m) => GUEST_MODULES.includes(m as string))) errs.push({ path: '/modules', code: 'not_allowed' });
    const days = b.days === undefined ? guestCfg.default_days : b.days;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > guestCfg.max_days) errs.push({ path: '/days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    if (!guestCfg.enabled) return problem(409, 'invalid_transition', 'Guest access is switched off.');
    const now = new Date();
    const row: GuestRow = { user_id: `gu-${guestRows.length + 1}-${now.getTime()}`, display_name: (b.display_name as string).trim(), email: (b.email as string).toLowerCase(), note: typeof b.note === 'string' ? b.note : null,
      expires_at: new Date(now.getTime() + (days as number) * 86_400_000).toISOString(), created_at: now.toISOString(), ended_at: null, end_reason: null, regions: b.regions as number[], modules: b.modules as string[] };
    guestRows.push(row);
    return HttpResponse.json({ guest: guestDto(row), temporary_password: 'Tmp-guest-sample' }, { status: 201 });
  }),
  http.post(`${B}/guests/:user_id/expiry`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ expires_at?: string; reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const r = guestRows.find((x) => x.user_id === params.user_id);
    if (!r) return problem(404, 'not_found', 'No such guest');
    if (r.ended_at) return problem(409, 'invalid_transition', 'The guest is already ended.');
    const t = new Date(b.expires_at ?? '');
    if (Number.isNaN(t.getTime()) || t.getTime() > Date.now() + guestCfg.max_days * 86_400_000) return fields({ path: '/expires_at', code: 'invalid' });
    r.expires_at = t.toISOString();
    return HttpResponse.json(guestDto(r));
  }),
  http.post(`${B}/guests/:user_id/end`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const r = guestRows.find((x) => x.user_id === params.user_id);
    if (!r) return problem(404, 'not_found', 'No such guest');
    if (r.ended_at) return problem(409, 'invalid_transition', 'The guest is already ended.');
    r.ended_at = new Date().toISOString(); r.end_reason = (b.reason ?? '').trim();
    return HttpResponse.json(guestDto(r));
  }),

  // ------------------------------------------------------------------ 0.15.232 (0243): the workspace logo of the identity
  http.put(`${B}/settings/identity/logo`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const f = await request.formData();
    const file = f.get('file') as { type?: string; size?: number; arrayBuffer?: () => Promise<ArrayBuffer> } | null;
    const reason = String(f.get('reason') ?? '');
    const errs: { path: string; code: string }[] = [];
    const okMime = (m: string) => ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'].includes(m);
    // duck-typed: the multipart parser's File is not always the window File
    if (!file || typeof file.arrayBuffer !== 'function' || !file.size) errs.push({ path: '/file', code: 'required' });
    else if (!okMime(String(file.type)) || file.size > 262144) errs.push({ path: '/file', code: 'invalid' });
    if (reason.trim().length < 3 || reason.length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (identity().logo && !request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().logo?.version ?? -1); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    const bytes = new Uint8Array(await file!.arrayBuffer!());
    putUiAssetBytes('logo', String(file!.type), bytes);
    identity().logo = { key: 'logo', mime: String(file!.type), enabled: true, show_on_login: identity().logo?.show_on_login ?? false, use_as_favicon: identity().logo?.use_as_favicon ?? false, version: (identity().logo?.version ?? 0) + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } };
    save();
    return HttpResponse.json(identity().logo, tag(identity().logo!.version));
  }),
  http.patch(`${B}/settings/identity/logo`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!identity().logo) return fields({ path: '/key', code: 'not_found' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().logo!.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (identity().logo!.enabled === b.enabled) return problem(409, 'invalid_transition', 'The logo is already in this state.');
    identity().logo!.enabled = b.enabled as boolean; identity().logo!.version += 1; identity().logo!.updated_at = new Date().toISOString();
    save();
    return HttpResponse.json(identity().logo, tag(identity().logo!.version));
  }),
  http.patch(`${B}/settings/identity/logo/display`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ show_on_login?: unknown; use_as_favicon?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['show_on_login', 'use_as_favicon', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.show_on_login !== 'boolean') errs.push({ path: '/show_on_login', code: 'required' });
    if (typeof b.use_as_favicon !== 'boolean') errs.push({ path: '/use_as_favicon', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!identity().logo) return fields({ path: '/key', code: 'not_found' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().logo!.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const l = identity().logo!;
    if (l.show_on_login === b.show_on_login && l.use_as_favicon === b.use_as_favicon) return problem(409, 'invalid_transition', 'The logo is already shown this way.');
    l.show_on_login = b.show_on_login as boolean; l.use_as_favicon = b.use_as_favicon as boolean; l.version += 1; l.updated_at = new Date().toISOString();
    save();
    return HttpResponse.json(l, tag(l.version));
  }),
  http.put(`${B}/settings/identity/product-name`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ name?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['name', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const n = typeof b.name === 'string' ? b.name.trim() : '';
    if (typeof b.name !== 'string') errs.push({ path: '/name', code: 'required' });
    else if (n.length < 2 || n.length > 60 || [...n].some((c) => c.charCodeAt(0) < 32)) errs.push({ path: '/name', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, productName.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (productName.name === n) return problem(409, 'invalid_transition', 'This is already the product name.');
    productName.name = n; productName.version += 1;
    return HttpResponse.json(productNameView(), tag(productName.version));
  }),
  http.get(`${B}/ui/public/product-name`, () => HttpResponse.json(productNameView(), { headers: { 'Cache-Control': 'public, max-age=30', ETag: `"${productName.version}"` } })),
  http.get(`${B}/ui/public/manifest`, () => HttpResponse.json({ name: productName.name, short_name: productName.name.length <= 12 ? productName.name : productName.name.split(/\s+/).filter(Boolean).map((w) => w[0]!.toUpperCase()).join(''), start_url: '/field', scope: '/', display: 'standalone' },
    { headers: { 'Content-Type': 'application/manifest+json' } })),
  // Public reads (no session): only for an enabled logo whose purpose an admin switched on (both off by default).
  http.get(`${B}/ui/public/identity`, () => {
    const l = identity().logo;
    const on = (k: 'show_on_login' | 'use_as_favicon') => (l && l.enabled && l[k] ? { version: l.version, mime: l.mime } : null);
    return HttpResponse.json({ login: on('show_on_login'), favicon: on('use_as_favicon') }, { headers: { 'Cache-Control': 'public, max-age=30' } });
  }),
  http.get(`${B}/ui/public/logo/:purpose`, ({ params }) => {
    const l = identity().logo; const a = uiAssetBytesOf('logo');
    const k = params.purpose === 'login' ? 'show_on_login' : params.purpose === 'favicon' ? 'use_as_favicon' : null;
    if (!a || !l || !k || !l.enabled || !l[k]) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    return new HttpResponse(a.bytes, { headers: { 'Content-Type': a.mime, ETag: `"${l.version}"` } });
  }),
  http.get(`${B}/ui/assets/:key`, ({ params }) => {
    const g = guard(); if (g) return g;
    const key = String(params.key);
    const meta = identity().logo;
    const a = uiAssetBytesOf(key);
    if (!a || !meta || meta.key !== key || !meta.enabled) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    return new HttpResponse(a.bytes, { headers: { 'Content-Type': a.mime, ETag: `"${meta.version}"` } });
  }),

  // ------------------------------------------------------------------ 0.15.312: operational limits
  http.get(`${B}/settings/training-mode`, () => { const g = guard(); if (g) return g; const j = trainingView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/training-mode`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ on?: unknown; text_en?: unknown; text_ar?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['on', 'text_en', 'text_ar', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.on !== 'boolean') errs.push({ path: '/on', code: 'required' });
    for (const k of ['text_en', 'text_ar'] as const) if (b[k] !== undefined && (typeof b[k] !== 'string' || (b[k] as string).length > 200)) errs.push({ path: `/${k}`, code: 'too_long' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, training.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const en = String(b.text_en ?? '').trim(), ar = String(b.text_ar ?? '').trim();
    if (training.on === b.on && training.text_en === en && training.text_ar === ar) return problem(409, 'invalid_transition', 'This is already the training mode in force.');
    const v = viewer()!;
    Object.assign(training, { on: b.on as boolean, text_en: en, text_ar: ar, version: training.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = trainingView();
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ files and exports limits (contract 0.15.2771)
  http.get(`${B}/settings/file-limits`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ...flState, ranges: FL_RANGES, environment: flEnv }, tag(flState.version)); }),
  http.put(`${B}/settings/file-limits`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, flState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    for (const [k, r] of Object.entries(FL_RANGES)) { const v = b[k]; if (!Number.isInteger(v) || (v as number) < r.min || (v as number) > r.max) errs.push({ path: `/${k}`, code: 'invalid' }); }
    if (errs.length) return fields(...errs);
    flState = { ...flState, company_file_max_mb: b.company_file_max_mb as number, media_export_max_items: b.media_export_max_items as number, presence_minutes: b.presence_minutes as number, finance_scan_max_rows: b.finance_scan_max_rows as number, version: flState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json({ ...flState, ranges: FL_RANGES, environment: flEnv }, tag(flState.version));
  }),
  // ------------------------------------------------------------------ unified engines settings (contract 0.15.10900)
  http.get(`${B}/engines/settings`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(enginesState, tag(enginesState.version)); }),
  http.put(`${B}/engines/settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, enginesState.version); if (p) return p;
    const b = (await request.json()) as { import?: Record<string, unknown>; export?: Record<string, unknown>; templates?: Record<string, unknown>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const bool = (path: string, v: unknown) => { if (typeof v !== 'boolean') errs.push({ path, code: 'invalid' }); };
    const int = (path: string, v: unknown, min: number, max: number) => { if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) errs.push({ path, code: 'invalid' }); };
    bool('/import/enabled', b.import?.enabled); bool('/import/inbox_enabled', b.import?.inbox_enabled); int('/import/paste_max_rows', b.import?.paste_max_rows, 1, 50000);
    bool('/export/enabled', b.export?.enabled); bool('/export/notify_on_done', b.export?.notify_on_done); int('/export/retention_days', b.export?.retention_days, 1, 90);
    bool('/templates/enabled', b.templates?.enabled); bool('/templates/render_preview', b.templates?.render_preview); bool('/templates/sanitize_html', b.templates?.sanitize_html);
    if (errs.length) return fields(...errs);
    enginesState = { import: b.import as typeof enginesState.import, export: b.export as typeof enginesState.export, templates: b.templates as typeof enginesState.templates, version: enginesState.version + 1, can_edit: true };
    return HttpResponse.json(enginesState, tag(enginesState.version));
  }),
  // ------------------------------------------------------------------ settings lists and inheritance (contract 0.15.9152, P-18)
  http.get(`${B}/settings/scoped`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url); const scope = u.searchParams.get('scope') ?? '';
    if (!SC_SCOPES.includes(scope)) return fields({ path: '/scope', code: 'invalid' });
    if (scope === 'global') return HttpResponse.json({ scope, items: [{ key: 'files.limits', value: { company_file_max_mb: flState.company_file_max_mb }, updated_at: null }] });
    const own = scOwner(scope, u.searchParams.get('project'), u.searchParams.get('user'), u.searchParams.get('device'));
    if (scope !== 'system' && !own) return fields({ path: `/${scope}`, code: 'required' });
    return HttpResponse.json({ scope, items: scRows.filter((r) => r.scope === scope && r.owner === own).map(({ key, value, owner, updated_at }) => ({ key, value, scope_project: scope === 'project' ? owner : null, scope_user: scope === 'user' ? owner : null, scope_device: scope === 'device' ? owner : null, updated_at })) });
  }),
  http.put(`${B}/settings/scoped`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; key?: string; scope?: string; project?: string; user?: string; device?: string; value?: unknown };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!b.key || !b.key.trim()) errs.push({ path: '/key', code: 'invalid' });
    if (!b.scope || !SC_SCOPES.includes(b.scope) || b.scope === 'global') errs.push({ path: '/scope', code: 'invalid' });
    if (b.value === undefined) errs.push({ path: '/value', code: 'required' });
    const own = scOwner(b.scope ?? '', b.project, b.user, b.device);
    if (b.scope && b.scope !== 'system' && b.scope !== 'global' && !own) errs.push({ path: `/${b.scope}`, code: 'required' });
    if (errs.length) return fields(...errs);
    const i = scRows.findIndex((r) => r.scope === b.scope && r.owner === own && r.key === b.key);
    const row = { key: b.key as string, scope: b.scope as string, owner: own, value: b.value, updated_at: new Date().toISOString() };
    if (i >= 0) scRows[i] = row; else scRows.push(row);
    return HttpResponse.json({ key: row.key, scope: row.scope, value: row.value });
  }),
  http.delete(`${B}/settings/scoped`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; key?: string; scope?: string; project?: string; user?: string; device?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const own = scOwner(b.scope ?? '', b.project, b.user, b.device);
    const i = scRows.findIndex((r) => r.scope === b.scope && r.owner === own && r.key === b.key);
    if (i >= 0) scRows.splice(i, 1);
    return HttpResponse.json({ key: b.key, scope: b.scope, deleted: i >= 0 });
  }),
  http.get(`${B}/settings/resolved`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url); const key = u.searchParams.get('key') ?? '';
    const v = viewer(); const me = v ? uid(v.employee_id ?? '9999') : null; // the session user id (sessionBody)
    const pick = (scope: string, own: string | null) => scRows.find((r) => r.scope === scope && r.owner === own && r.key === key);
    const hit = (me && pick('user', me)) || pick('device', u.searchParams.get('device')) || pick('project', u.searchParams.get('project')) || pick('system', null);
    return HttpResponse.json(hit ? { key, found: true, value: hit.value, scope: hit.scope } : { key, found: false, value: null, scope: null });
  }),
  // ------------------------------------------------------------------ settings registry + engine (contracts 0.15.9639, 0.15.9640, 0.15.9642)
  http.get(`${B}/settings/registry`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(regBody()); }),
  http.get(`${B}/settings/registry/completeness`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ complete: true, total_registered: regItems.length, in_settings_missing: [], in_system_values_missing: [], in_scoped_missing: [], rows_missing_owner: [], rows_missing_screen: [], no_screen: [] }); }),
  http.post(`${B}/settings/registry`, async () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(regBody(), { status: 201 }); }),
  http.put(`${B}/settings/registry/:key`, async () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(regBody()); }),
  http.get(`${B}/settings/engine/where-used`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: regItems.map((i) => ({ key: i.key, group: i.group, section: i.editor.section, screen: i.screen, consumers: i.consumers })), total: regItems.length }); }),
  http.get(`${B}/settings/engine/defaults`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [], limits: { retention_note: 'Retention may delete the earliest audit rows; then shipped is the oldest kept before, not the true shipped value.', never_saved_invisible: 'A setting that was never saved and is not declared in the registry does not appear here; a declared key appears with its registry default.', creation_rows_excluded: 'A creation row with no before is excluded from the shipped basis; the declared registry default is the fallback basis.', scoped_and_personal: 'Scoped settings and personal-appearance settings get no Changed dot; the section comes from the registry editor declaration.' } }); }),
  http.get(`${B}/settings/engine/search`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.get(`${B}/settings/engine/value`, () => problem(404, 'not_found', 'Not found')),
  http.put(`${B}/settings/engine/value`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { key?: string; scope?: string; value?: unknown; reason?: string };
    const item = regItems.find((i) => i.key === b.key);
    if (!item) return fields({ path: '/key', code: 'unregistered' });
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.key === 'notify_admins.cooldown_minutes' && !(typeof b.value === 'number' && Number.isInteger(b.value) && b.value >= 1 && b.value <= 1440))
      return fields({ path: '/value', code: 'invalid' });
    if (b.scope === 'global') { item.current_value = b.value; item.value = typeof b.value === 'string' ? b.value : JSON.stringify(b.value); item.is_set = true; item.value_version += 1; }
    return HttpResponse.json({ key: b.key, scope: b.scope, value: b.value, version: item.value_version });
  }),
  http.delete(`${B}/settings/engine/value`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { key?: string; scope?: string; reason?: string };
    const item = regItems.find((i) => i.key === b.key);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (item && b.scope === 'global') { item.current_value = item.default; item.is_set = false; item.value_version = 0; }
    return HttpResponse.json({ key: b.key, scope: b.scope, deleted: true });
  }),
  // ------------------------------------------------------------------ PMO type (PMO-13, decision PMO-D01)
  http.get(`${B}/settings/pmo-type`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json(pmoTypeView());
  }),
  http.put(`${B}/settings/pmo-type`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; type?: string; governance_limits?: Partial<typeof pmoLimitsState> };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!PMO_TYPE_VALUES.includes(b.type ?? '')) errs.push({ path: '/type', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const prev = pmoTypeState.type;
    pmoTypeState = { type: b.type as PmoType, version: pmoTypeState.version + 1, source: 'global' };
    if (b.governance_limits) pmoLimitsState = { ...pmoLimitsState, ...b.governance_limits, version: pmoLimitsState.version + 1 };
    return HttpResponse.json({ type: pmoTypeState.type, governance: PMO_TYPE_GOV[pmoTypeState.type], previous_type: prev, source: 'global', governance_limits: pmoLimitsState });
  }),
  // ------------------------------------------------------------------ carry open meeting actions (contract 0.15.6021)
  // ------------------------------------------------------------------ Connect Mobile full settings contract (contract 0.15.9732)
  http.get(`${B}/settings/connect-mobile-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...cmState, can_edit: isAdmin() }, tag(cmState.version)); }),
  http.get(`${B}/connect-mobile/app-releases`, () => { const g = guard(); if (g) return g; const open = cmState.enabled === true && cmState.kill_switch !== true; const direct = (cmState.settings as { distribution?: { directDownloadEnabled?: boolean } }).distribution?.directDownloadEnabled === true; const items = mpaRels.filter((r) => r.enabled && r.scan_status === 'scan_pass' && ['mobile:connect-mobile-android', 'mobile:connect-mobile-ios'].includes(r.card_key) && (isAdmin() || (open && (r.card_key !== 'mobile:connect-mobile-android' || direct)))).map((r) => ({ card_key: r.card_key, version: r.version, fingerprint: r.fingerprint, changelog_en: r.changelog_en, changelog_ar: r.changelog_ar, scan_status: r.scan_status, enabled: r.enabled })); return HttpResponse.json({ items }); }),
  http.put(`${B}/settings/connect-mobile-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, cmState.version); if (p) return p;
    const b = (await request.json()) as { value?: Record<string, unknown>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const value = b.value ?? {};
    for (const k of Object.keys(value)) {
      const cmText = ['push_apns_team_id', 'push_apns_key_id', 'push_fcm_project_id'];
      if (!['enabled', 'install_prompt', 'android_capacitor', 'ios_capacitor', 'settings', 'push_apns_enabled', 'push_fcm_enabled', 'push_apns_sandbox', ...cmText].includes(k)) errs.push({ path: `/value/${k}`, code: 'unknown_field' });
      else if (k === 'settings' ? (typeof value[k] !== 'object' || value[k] === null) : cmText.includes(k) ? typeof value[k] !== 'string' : typeof value[k] !== 'boolean') errs.push({ path: `/value/${k}`, code: 'invalid' });
    }
    if (errs.length) return fields(...errs);
    const v = viewer()!;
    const inc = (value.settings ?? {}) as Record<string, unknown>;
    const deep: Record<string, unknown> = { ...cmState.settings, ...inc };
    for (const sec of ['distribution', 'auth', 'offline', 'connect', 'employee', 'notifications', 'capture', 'location', 'accessibility', 'lifecycle', 'bearer']) {
      deep[sec] = { ...(cmState.settings as unknown as Record<string, object>)[sec], ...((inc[sec] as object) ?? {}) };
    }
    const merged = resolveConnectMobileSettings(deep);
    cmState = { ...cmState, ...connectMobileValue(merged),
      kill_switch: merged.killSwitch, offline_enabled: merged.offline.enabled, offline_conflict_rule: merged.offline.conflictRule, bearer_write_enabled: merged.bearer.writeScopeEnabled,
      max_devices_per_user: merged.auth.maxDevicesPerUser, push_enabled: merged.notifications.pushEnabled, push_bundle_id: merged.distribution.bundleId,
      push_apns_enabled: (value.push_apns_enabled as boolean) ?? cmState.push_apns_enabled,
      push_fcm_enabled: (value.push_fcm_enabled as boolean) ?? cmState.push_fcm_enabled,
      push_apns_sandbox: (value.push_apns_sandbox as boolean) ?? cmState.push_apns_sandbox,
      push_apns_team_id: (value.push_apns_team_id as string) ?? cmState.push_apns_team_id,
      push_apns_key_id: (value.push_apns_key_id as string) ?? cmState.push_apns_key_id,
      push_fcm_project_id: (value.push_fcm_project_id as string) ?? cmState.push_fcm_project_id,
      version: cmState.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } };
    return HttpResponse.json(cmState, tag(cmState.version));
  }),
  http.get(`${B}/settings/connect-mobile-push-keys`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(cmPushKeys); }),
  http.put(`${B}/settings/connect-mobile-push-keys`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { provider?: string; key?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.provider !== 'apns' && b.provider !== 'fcm') return fields({ path: '/provider', code: 'invalid' });
    cmPushKeys = { ...cmPushKeys, [`${b.provider}_configured`]: b.key !== null, updated_at: new Date().toISOString() };
    return HttpResponse.json(cmPushKeys);
  }),
  http.get(`${B}/settings/meeting-carry-over`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(mcState, tag(mcState.version)); }),
  http.put(`${B}/settings/meeting-carry-over`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, mcState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (errs.length) return fields(...errs);
    const v = viewer()!;
    mcState = { enabled: b.enabled as boolean, version: mcState.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } };
    return HttpResponse.json(mcState, tag(mcState.version));
  }),
  http.get(`${B}/registers/meetings/records/:id/carry-state`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ enabled: mcState.enabled, can_carry: false, previous: null, open_count: 0, carried_count: 0, carried_to: [] }); }),
  http.post(`${B}/registers/meetings/records/:id/carry-actions`, () => { const g = guard(); if (g) return g; if (!mcState.enabled) return problem(409, 'invalid_transition', 'Carrying open actions is switched off.'); return HttpResponse.json({ carried: 0, skipped: 0, previous_entity_id: null }); }),
  // ------------------------------------------------------------------ backup settings (audit P14 gap 12)
  // ------------------------------------------------------------------ file storage driver (P15 gap #13, migration 9637)
  http.get(`${B}/settings/storage-driver`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(sdStatus); }),
  http.get(`${B}/settings/storage-driver/requests`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const status = new URL(request.url).searchParams.get('status');
    return HttpResponse.json(sdRequests.filter((r) => !status || r.status === status));
  }),
  http.post(`${B}/settings/storage-driver/requests`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(typeof b.reason === 'string' ? b.reason : undefined); if (r) return r;
    const errs = sdTargetErrs(b); if (errs.length) return fields(...errs);
    if (sdRequests.some((x) => x.status === 'pending')) return fields({ path: '/driver', code: 'invalid' });
    const v = viewer()!;
    const row: SdReq = { id: `sd-req-${++sdSeq}`, requested_driver: b.driver as 'local' | 's3',
      endpoint: typeof b.endpoint === 'string' && b.endpoint.trim() !== '' ? b.endpoint.trim() : null,
      bucket: typeof b.bucket === 'string' && b.bucket.trim() !== '' ? b.bucket.trim() : null,
      region: typeof b.region === 'string' && b.region.trim() !== '' ? b.region.trim() : null,
      local_dir: typeof b.local_dir === 'string' && b.local_dir.trim() !== '' ? b.local_dir.trim() : null,
      reason: (b.reason as string).trim(), status: 'pending', created_at: new Date().toISOString(),
      requested_by: uid(v.employee_id ?? '9999'), requester_name: v.name,
      decided_by: null, decider_name: null, decided_at: null, decision_reason: null,
      applied_by: null, applier_name: null, applied_at: null, row_version: 1 };
    sdRequests.unshift(row);
    return HttpResponse.json({ id: row.id }, { status: 201 });
  }),
  http.post(`${B}/settings/storage-driver/requests/:id/withdraw`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const row = sdRequests.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The request does not exist.');
    if (row.status !== 'pending') return problem(409, 'invalid_transition', 'Only a pending request can be withdrawn.');
    const b = await body<{ reason?: string }>(request);
    if (typeof b.reason === 'string' && b.reason.trim() !== '') { const r = reasonErr(b.reason); if (r) return r; row.decision_reason = b.reason.trim(); }
    const v = viewer()!;
    row.status = 'withdrawn'; row.decided_by = uid(v.employee_id ?? '9999'); row.decider_name = v.name; row.decided_at = new Date().toISOString(); row.row_version += 1;
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/settings/storage-driver/requests/:id/mark-applied`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const row = sdRequests.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The request does not exist.');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, row.row_version); if (p) return p;
    const v = viewer()!;
    if (row.requested_by === uid(v.employee_id ?? '9999')) return problem(409, 'invalid_transition', 'The requester may not mark an own request applied.');
    if (row.status !== 'pending') return problem(409, 'invalid_transition', 'Only a pending request can be marked applied.');
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(typeof b.reason === 'string' ? b.reason : undefined); if (r) return r;
    row.status = 'applied'; row.applied_by = uid(v.employee_id ?? '9999'); row.applier_name = v.name; row.applied_at = new Date().toISOString(); row.decision_reason = (b.reason as string).trim(); row.row_version += 1;
    return HttpResponse.json({ id: row.id, status: 'applied', row_version: row.row_version }, tag(row.row_version));
  }),
  http.get(`${B}/settings/storage-protection`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(spState, tag(spState.version)); }),
  http.put(`${B}/settings/storage-protection`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const p = ver(request, spState.version); if (p) return p;
    const num = (k: string, lo: number, hi: number) => typeof b[k] === 'number' && Number.isInteger(b[k]) && (b[k] as number) >= lo && (b[k] as number) <= hi;
    if (!num('download_link_ttl_minutes', 1, 1440) || !num('retention_days', 0, 3650) || !num('purge_batch', 1, 1000)
      || typeof b.download_link_one_time !== 'boolean' || typeof b.auto_delete_enabled !== 'boolean') return fields({ path: '/', code: 'invalid' });
    spState = { ...spState, download_link_ttl_minutes: b.download_link_ttl_minutes as number, download_link_one_time: b.download_link_one_time,
      auto_delete_enabled: b.auto_delete_enabled, retention_days: b.retention_days as number, purge_batch: b.purge_batch as number,
      version: spState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(spState, tag(spState.version)); }),
  http.get(`${B}/settings/backup`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(backupView(), tag(0)); }),
  http.get(`${B}/settings/storage`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(storageState, tag(storageState.version)); }),
  http.put(`${B}/settings/storage`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    storageState = { ...storageState, enabled: b.enabled === true, endpoint: String(b.endpoint ?? ''), bucket: String(b.bucket ?? ''),
      region: String(b.region ?? 'us-east-1'), access_key: String(b.access_key ?? ''),
      has_secret: b.clear_secret === true ? false : Boolean(b.secret_key) || storageState.has_secret,
      version: storageState.version + 1, updated_at: new Date().toISOString(),
      effective: b.enabled === true ? { driver: 's3', source: 'settings', bucket: String(b.bucket ?? ''), endpoint: String(b.endpoint ?? '') }
        : { driver: 'local', source: 'local', bucket: null, endpoint: null } };
    return HttpResponse.json(storageState, tag(storageState.version)); }),
  http.post(`${B}/settings/storage/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: true, detail: 'Connected: the bucket answered a write, read and delete round trip.' }); }),
  http.get(`${B}/settings/backup/activation`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(backupActState, tag(backupActState.version)); }),
  http.put(`${B}/settings/backup/activation`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    backupActState = { ...backupActState, enabled: b.enabled === true, destination: b.destination === 's3' ? 's3' : 'local',
      schedule_hour: Number(b.schedule_hour ?? 2), retention_copies: Number(b.retention_copies ?? 14),
      endpoint: String(b.endpoint ?? ''), bucket: String(b.bucket ?? ''), region: String(b.region ?? 'us-east-1'),
      access_key: String(b.access_key ?? ''),
      has_secret: b.clear_secret === true ? false : Boolean(b.secret_key) || backupActState.has_secret,
      version: backupActState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(backupActState, tag(backupActState.version)); }),
  http.post(`${B}/settings/backup/activation/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: true, detail: 'Connected: destination round trip passed and pg_dump is available.', scratch_database: { can_create: true, detail: 'The application database role may create the isolated scratch database the restore drill needs.' } }); }),
  http.post(`${B}/settings/backup/activation/run`, () => { const g = needAdmin(); if (g) return g;
    backupActState = { ...backupActState, last_run: { ok: true, at: new Date().toISOString(), destination: backupActState.destination, location: 'backups/backup-mock.dump', size_bytes: 1024, checksum: 'a'.repeat(64), reason: 'mock run' } };
    return HttpResponse.json(backupActState.last_run); }),
  http.post(`${B}/settings/backup/restore/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: true, detail: 'Readable pg_dump archive with 10 entries.', entries: 10, scratch_database: { can_create: true, detail: 'The application database role may create the isolated scratch database the restore drill needs.' } }); }),
  http.post(`${B}/settings/backup/restore/run`, () => { const g = needAdmin(); if (g) return g;
    backupActState = { ...backupActState, last_restore: { ok: true, at: new Date().toISOString(), tables: 42, reason: 'mock drill', detail: 'Restored into a scratch database, counted 42 public tables, then dropped it. The live database was not touched.' } };
    return HttpResponse.json(backupActState.last_restore); }),
  http.post(`${B}/settings/backup/restore/live`, () => { const g = needAdmin(); if (g) return g;
    backupActState = { ...backupActState, last_restore: { ok: true, live: true, at: new Date().toISOString(), safety_dump: 'backups/pre-live-restore-mock.dump', reason: 'mock live restore', detail: 'Live database restored from the uploaded archive; the pre-restore safety dump is kept at backups/pre-live-restore-mock.dump.' } };
    return HttpResponse.json(backupActState.last_restore); }),
  http.get(`${B}/settings/backup/archiving`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: archiveState }); }),
  http.put(`${B}/settings/backup/archiving/:domain`, async ({ request, params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    const p = ver(request, row.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown>;
    Object.assign(row, { enabled: b.enabled === true, retention_days: Number(b.retention_days ?? row.retention_days),
      archive_before_delete: b.archive_before_delete !== false, legal_hold: b.legal_hold === true,
      schedule_enabled: b.schedule_enabled === true, schedule_hour: Number(b.schedule_hour ?? row.schedule_hour),
      version: row.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(row, tag(row.version)); }),
  http.post(`${B}/settings/backup/archiving/:domain/test`, ({ params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    return HttpResponse.json({ domain: row.domain, enabled: row.enabled, legal_hold: row.legal_hold, retention_days: row.retention_days, due: 0, dry_run: true }); }),
  http.post(`${B}/settings/backup/archiving/:domain/run`, ({ params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    if (row.legal_hold) return problem(409, 'legal_hold', 'A legal hold stops archiving for this domain.');
    if (!row.enabled) return problem(409, 'invalid_transition', 'Enable the archiving policy before running it.');
    row.last_run = { domain: row.domain, archived: 0, deleted: 0, retention_days: row.retention_days, trigger: 'manual', ok: true, at: new Date().toISOString() };
    return HttpResponse.json(row.last_run); }),
  http.post(`${B}/settings/backup/archiving/:domain/reset`, ({ request, params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    const p = ver(request, row.version); if (p) return p;
    Object.assign(row, { enabled: false, retention_days: row.domain === 'mail' ? 90 : 365, archive_before_delete: true,
      schedule_enabled: false, schedule_hour: 3,
      legal_hold: false, version: row.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(row, tag(row.version)); }),
  // ------------------------------------------------------------------ system values (contract 0.15.2785)
  http.get(`${B}/settings/system-values/:group`, ({ params }) => { const g = needAdmin(); if (g) return g; const j = svOut(String(params.group)); return j ? HttpResponse.json(j, tag(svState.version)) : problem(404, 'not_found', 'Unknown group'); }),
  http.put(`${B}/settings/system-values/:group`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, svState.version); if (p) return p;
    const grp = String(params.group);
    if (!svOut(grp)) return problem(404, 'not_found', 'Unknown group');
    const b = (await request.json()) as { values?: Record<string, unknown>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    for (const [k, v] of Object.entries(b.values ?? {})) {
      const it = SV_CATALOGUE.find((c) => c.group === grp && c.key === k);
      if (!it) { errs.push({ path: `/values/${k}`, code: 'unknown_key' }); continue; }
      const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= (it.min ?? 0) && (n as number) <= (it.max ?? 0);
      const good = it.kind === 'bool' ? typeof v === 'boolean' : it.kind === 'int' ? ok(v) : it.kind === 'enum' ? typeof v === 'string' && (it.values ?? []).includes(v) : Array.isArray(v) && v.length >= (it.min_items ?? 1) && v.length <= (it.max_items ?? 1) && v.every(ok);
      if (!good) errs.push({ path: `/values/${k}`, code: 'invalid' });
    }
    if (errs.length) return fields(...errs);
    Object.assign(svState.values, b.values);
    svState.version += 1;
    return HttpResponse.json(svOut(grp), tag(svState.version));
  }),
  // ------------------------------------------------------------------ schedules (contract 0.15.2772)
  http.get(`${B}/settings/schedules`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(scOut(), tag(scState.version)); }),
  http.put(`${B}/settings/schedules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, scState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    for (const k of Object.keys(SC_DEFAULTS)) { const v = b[k]; if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 23) errs.push({ path: `/${k}`, code: 'invalid' }); }
    if (errs.length) return fields(...errs);
    scState = { ...scState, daily: b.daily as number, storage_purge: b.storage_purge as number, malware_rescan: b.malware_rescan as number, integrity: b.integrity as number, version: scState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(scOut(), tag(scState.version));
  }),
  http.post(`${B}/settings/schedules/run-now`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { code?: string; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!b.code || !SC_RUN.includes(b.code)) errs.push({ path: '/code', code: 'invalid' });
    if (errs.length) return fields(...errs);
    return HttpResponse.json({ job: b.code, started: true }, { status: 202 });
  }),
  http.get(`${B}/settings/ops-limits`, () => { const g = guard(); if (g) return g; const j = opsView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/ops-limits`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ values?: Record<string, unknown>; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['values', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (!b.values || typeof b.values !== 'object') errs.push({ path: '/values', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(b.values ?? {})) {
      const c = OPS_CATALOGUE.find((x) => x.key === k);
      if (!c) errs.push({ path: `/values/${k}`, code: 'unknown' });
      else if (typeof v !== 'number' || !Number.isInteger(v)) errs.push({ path: `/values/${k}`, code: 'invalid' });
      else if (v < c.min || v > c.max) errs.push({ path: `/values/${k}`, code: 'out_of_range' });
      else clean[k] = v;
    }
    if ((clean['session.absolute_hours'] ?? 12) < (clean['session.idle_hours'] ?? 8)) errs.push({ path: '/values/session.absolute_hours', code: 'invalid' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, opsLimits.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (JSON.stringify(Object.entries(clean).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) === JSON.stringify(Object.entries(opsLimits.stored).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)))) return problem(409, 'invalid_transition', 'These are already the limits in force.');
    const v = viewer()!;
    Object.assign(opsLimits, { stored: clean, version: opsLimits.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = opsView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.1: the shared layout of the side menu
  http.get(`${B}/settings/nav-layout`, () => { const g = guard(); if (g) return g; const j = navView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/nav-layout`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, NL().version); if (p) return p;
    const b = await body<{ layout?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['layout', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (!('layout' in b)) errs.push({ path: '/layout', code: 'required' });
    const clean = b.layout === null ? { layout: null, errors: [] } : cleanNavLayout(b.layout);
    errs.push(...clean.errors);
    if (errs.length) return fields(...errs);
    const cur = NL().layout ?? null;
    if (JSON.stringify(cur) === JSON.stringify(clean.layout)) return problem(409, 'invalid_transition', clean.layout === null ? 'The menu already follows the default layout.' : 'This is already the layout of the menu.');
    Object.assign(NL(), { layout: clean.layout, version: NL().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const j = navView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.14.2 (Q441): the mail notification kinds (System Admin only)
  http.get(`${B}/settings/mail-notification-kinds`, () => {
    const g = needAdmin(); if (g) return g;
    const m = MK();
    return HttpResponse.json({ kinds: [...m.kinds, ...m.unknown], unknown_kinds: m.unknown, catalogue: MAIL_KIND_CATALOGUE, version: m.version, updated_at: m.updated_at, updated_by: m.updated_by ? ref(m.updated_by) : null }, tag(m.version));
  }),
  http.put(`${B}/settings/mail-notification-kinds`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MK().version); if (p) return p;
    const b = await body<{ kinds?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['kinds', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (!Array.isArray(b.kinds)) errs.push({ path: '/kinds', code: 'invalid' });
    else if (b.kinds.length > 100) errs.push({ path: '/kinds', code: 'too_many' });
    else (b.kinds as unknown[]).forEach((k, i) => {
      if (typeof k !== 'string' || !/^[a-z][a-z0-9_]{1,59}$/.test(k)) errs.push({ path: `/kinds/${i}`, code: 'invalid' });
      else if (/^(security_|integrity_|audit_integrity|break_glass|retention_)/.test(k)) errs.push({ path: `/kinds/${i}`, code: 'reserved_kind' });
      else if (!MAIL_KIND_CATALOGUE.some((c) => c.kind === k)) errs.push({ path: `/kinds/${i}`, code: 'unknown_kind' });
      else if ((b.kinds as unknown[]).indexOf(k) !== i) errs.push({ path: `/kinds/${i}`, code: 'duplicate' });
    });
    if (errs.length) return fields(...errs);
    Object.assign(MK(), { kinds: [...(b.kinds as string[])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)), unknown: [], version: MK().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const m = MK();
    return HttpResponse.json({ kinds: m.kinds, unknown_kinds: [], catalogue: MAIL_KIND_CATALOGUE, version: m.version, updated_at: m.updated_at, updated_by: ref(m.updated_by!) }, tag(m.version));
  }),

  // ------------------------------------------------------------------ 0.15.261: the mail policy (System Admin only)
  http.get(`${B}/settings/mail-policy`, () => {
    const g = needAdmin(); if (g) return g;
    const m = MP();
    return HttpResponse.json({ ...m, catalogue: MAIL_KIND_CATALOGUE, block_public_sharing: false, updated_by: m.updated_by ? ref(m.updated_by) : null }, tag(m.version));
  }),
  http.put(`${B}/settings/mail-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MP().version); if (p) return p;
    const b = await body<{ reason?: string; enabled?: boolean; mode?: string; internal_domains?: string[]; kinds?: Record<string, { enabled: boolean; mode: string }> }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.mode !== 'internal_only' && b.mode !== 'internal_external') errs.push({ path: '/mode', code: 'invalid' });
    (b.internal_domains ?? []).forEach((d, i) => { if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) errs.push({ path: `/internal_domains/${i}`, code: 'invalid' }); });
    Object.keys(b.kinds ?? {}).forEach((k) => { if (!MAIL_KIND_CATALOGUE.some((c) => c.kind === k)) errs.push({ path: `/kinds/${k}`, code: 'unknown_kind' }); });
    if (errs.length) return fields(...errs);
    Object.assign(MP(), { enabled: b.enabled!, mode: b.mode!, internal_domains: b.internal_domains ?? [], kinds: b.kinds ?? {}, version: MP().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const m = MP();
    return HttpResponse.json({ ...m, catalogue: MAIL_KIND_CATALOGUE, block_public_sharing: false, updated_by: ref(m.updated_by!) }, tag(m.version));
  }),

  // ------------------------------------------------------------------ 0.15.1420: approval limits (read: everyone; write: System Admin)
  http.get(`${B}/settings/approvals/limits`, () => {
    const g = guard(); if (g) return g;
    const m = AL();
    return HttpResponse.json({ ...m, can_edit: isAdmin(), updated_by: m.updated_by ? ref(m.updated_by) : null }, tag(m.version));
  }),
  http.put(`${B}/settings/approvals/limits`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, AL().version); if (p) return p;
    const b = await body<{ reason?: string; rows?: { register_key: string; role: string; level: number; max_amount: number; amount_field: string }[] }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    (b.rows ?? []).forEach((r, i) => {
      if (!r.register_key?.trim()) errs.push({ path: `/rows/${i}/register_key`, code: 'required' });
      if (!r.role?.trim()) errs.push({ path: `/rows/${i}/role`, code: 'required' });
      if (![1, 2, 3].includes(r.level)) errs.push({ path: `/rows/${i}/level`, code: 'invalid' });
      if (!(r.max_amount >= 0)) errs.push({ path: `/rows/${i}/max_amount`, code: 'invalid' });
      if (!r.amount_field?.trim()) errs.push({ path: `/rows/${i}/amount_field`, code: 'required' });
    });
    if (errs.length) return fields(...errs);
    Object.assign(AL(), { rows: b.rows ?? [], version: AL().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const m = AL();
    return HttpResponse.json({ ...m, can_edit: true, updated_by: ref(m.updated_by!) }, tag(m.version));
  }),

  // ------------------------------------------------------------------ SLA rule sets (0.2.6)
  http.get(`${B}/settings/sla-rules`, () => {
    const g = guard(); if (g) return g;
    const act = C().slaSets.find((x) => x.is_active)!;
    return page(act.rules.map((r, i) => ({ id: `99100000-0000-4000-8000-0000000000${10 + i}`, ...r, effective_from: act.effective_from!, reason: act.reason, open_task_count: OPEN_TASKS[r.task_code] ?? 0, set_version: act.version })));
  }),
  http.get(`${B}/workflow/versions`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [{ version: 1, status: 'published', is_current: true, light_revision: 1, parent_version: null, site_count: 150 }] }); }),
  http.get(`${B}/workflow/versions/:v`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (params.v !== '1') return problem(404, 'not_found', 'Version not found');
    return HttpResponse.json({ version: 1, status: 'published', is_current: true, light_revision: 1, milestones: MILESTONES, gates: GATES, placements: TASK_DEFS.map((t) => ({ task_code: t.code, stage_code: t.stage_code, sort_order: t.sort_order })) });
  }),
  http.get(`${B}/settings/task-definitions`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: TASK_DEFS }); }),
  http.get(`${B}/issues/stopped-rows`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [], counts: { total: 0, not_classified: 0 } }); }),
  http.get(`${B}/settings/issue-task-map`, () => {
    const g = needAdmin(); if (g) return g;
    const items = TASK_DEFS.map((t, i) => ({ task_code: t.code, name_en: t.name_en, name_ar: null, stage_code: 'MS1', stage_seq: 1 + Math.floor(i / 5), category: 'Other', blocker_reason: null, is_active: true, not_classified: false }));
    return HttpResponse.json({ items, counts: { total: items.length, not_classified: 0 } });
  }),
  http.put(`${B}/settings/issue-task-map/:task_code`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { category: string; reason?: string | null; is_active?: boolean };
    return HttpResponse.json({ task_code: String(params.task_code), category: b.category, reason: b.reason ?? null, is_active: b.is_active ?? true });
  }),
  http.get(`${B}/settings/sla-rule-sets`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const st = new URL(request.url).searchParams.get('status');
    return page(C().slaSets.filter((x) => !st || x.status === st).sort((a, b) => b.version - a.version).map(slaSummary));
  }),
  http.post(`${B}/settings/sla-rule-sets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    const unk = Object.keys(b).filter((k) => k !== 'reason').map((k) => ({ path: `/${k}`, code: 'unknown_key' }));
    if (unk.length) return fields(...unk);
    const r = reasonErr(b.reason); if (r) return r;
    if (C().slaSets.some((x) => x.status === 'draft')) return problem(409, 'duplicate', 'A draft already exists', { errors: [{ path: '/', code: 'duplicate' }] });
    const base = C().slaSets.find((x) => x.is_active)!;
    const d: SlaSetRec = { ...base, id: crypto.randomUUID(), version: Math.max(...C().slaSets.map((x) => x.version)) + 1, status: 'draft', is_active: false, effective_from: null, effective_to: null, base_version: base.version, reason: b.reason!.trim(), created_by: me(), created_at: new Date().toISOString(), published_by: null, published_at: null, apply_to_open_tasks: null, affected_open_tasks: null, rules: structuredClone(base.rules), _rev: 1 };
    C().slaSets.push(d); save();
    return HttpResponse.json(slaOut(d), { status: 201, ...tag(d._rev) });
  }),
  http.get(`${B}/settings/sla-rule-sets/:id`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    return HttpResponse.json(slaOut(x), tag(x._rev));
  }),
  http.patch(`${B}/settings/sla-rule-sets/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be changed');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    const b = await body<{ reason?: string; rules?: SlaTaskRule[] } & Record<string, unknown>>(request);
    const unk = Object.keys(b).filter((k) => !['reason', 'rules'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' }));
    if (unk.length) return fields(...unk);
    const r = reasonErr(b.reason); if (r) return r;
    if (!Array.isArray(b.rules) || !b.rules.length) return fields({ path: '/rules', code: 'required' });
    const errs = validateSlaRules(b.rules); if (errs.length) return fields(...errs);
    for (const nr of b.rules) { const i = x.rules.findIndex((o) => o.task_code === nr.task_code); if (i < 0) x.rules.push(nr); else x.rules[i] = nr; }
    Object.assign(x, { reason: b.reason!.trim(), rule_count: x.rules.length, _rev: x._rev + 1 }); save();
    return HttpResponse.json(slaOut(x), tag(x._rev));
  }),
  http.post(`${B}/settings/sla-rule-sets/:id/preview`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be previewed');
    const b = await body<{ effective_date?: string }>(request);
    const e = dateErrs(b.effective_date, 'sla'); if (e.length) return fields(...e);
    return HttpResponse.json(slaPreview(x, b.effective_date!));
  }),
  http.post(`${B}/settings/sla-rule-sets/:id/publish`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be published');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ effective_date?: string; reason?: string; apply_to_open_tasks?: unknown } & Record<string, unknown>>(request);
    const unk = Object.keys(b).filter((k) => !['effective_date', 'reason', 'apply_to_open_tasks'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' }));
    const errs = [...unk, ...((b.reason ?? '').trim().length < 3 ? [{ path: '/reason', code: 'required' }] : []), ...dateErrs(b.effective_date, 'sla'), ...validateSlaRules(x.rules.map((r, i) => ({ ...r, __i: i })))];
    if (b.apply_to_open_tasks !== undefined && typeof b.apply_to_open_tasks !== 'boolean') errs.push({ path: '/apply_to_open_tasks', code: 'invalid' });
    if (!errs.length && JSON.stringify(canon(x.rules)) === JSON.stringify(canon(C().slaSets.find((s) => s.is_active)!.rules))) errs.push({ path: '/', code: 'no_changes' });
    if (errs.length) return fields(...errs);
    // A regional delegate may re-point open tasks only in their own regions; the mock treats any delegate as regional.
    if (b.apply_to_open_tasks && C().actingDelegate) return problem(403, 'action_forbidden', 'A regional delegate can apply a rule only to open tasks in their regions');
    const apply = b.apply_to_open_tasks === true, n = apply ? slaPreview(x, b.effective_date!).changed_due_date_count : 0;
    const today = tripoliToday(), prev = C().slaSets.find((s) => s.is_active)!;
    prev.effective_to = b.effective_date!;
    if (b.effective_date! <= today) { prev.is_active = false; x.is_active = true; }
    Object.assign(x, { status: 'published', effective_from: b.effective_date!, reason: b.reason!.trim(), published_by: me(), published_at: new Date().toISOString(), apply_to_open_tasks: apply, affected_open_tasks: n, _rev: x._rev + 1 }); save();
    return HttpResponse.json({ rule_set: slaSummary(x), affected_open_tasks: n, recalculation_job_id: n ? `job-${crypto.randomUUID().slice(0, 8)}` : null });
  }),

  // ------------------------------------------------------------------ weight sets (0.2.6)
  http.get(`${B}/settings/weight-sets`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, code = u.get('code'), st = u.get('status');
    return HttpResponse.json({ items: C().weightSets.filter((w) => (!code || w.code === code) && (!st || w.status === st)).sort((a, b) => a.code.localeCompare(b.code) || b.version - a.version).map(wOut) });
  }),
  http.post(`${B}/settings/weight-sets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ code?: string; base_set_id?: string; reason?: string } & Record<string, unknown>>(request);
    const errs = [...Object.keys(b).filter((k) => !['code', 'base_set_id', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' })), ...(['project_status', 'health_index', 'delay_attribution'].includes(b.code ?? '') ? [] : [{ path: '/code', code: 'required' }]), ...((b.reason ?? '').trim().length < 3 ? [{ path: '/reason', code: 'required' }] : [])];
    if (errs.length) return fields(...errs);
    if (C().weightSets.some((w) => w.code === b.code && w.status === 'draft')) return problem(409, 'duplicate', 'A draft of this set already exists', { errors: [{ path: '/code', code: 'duplicate' }] });
    const base = b.base_set_id ? C().weightSets.find((w) => w.id === b.base_set_id) : C().weightSets.find((w) => w.code === b.code && w.is_active);
    if (!base) return problem(404, 'not_found', 'No set to copy');
    if (base.code !== b.code) return fields({ path: '/base_set_id', code: 'invalid' });
    const d: WeightRec = { ...structuredClone(base), id: crypto.randomUUID(), version: Math.max(...C().weightSets.filter((w) => w.code === b.code).map((w) => w.version)) + 1, status: 'draft', is_active: false, effective_from: tripoliToday(), effective_to: null, reason: b.reason!.trim(), changed_by: me(), created_at: new Date().toISOString(), published_at: null, _rev: 1 };
    C().weightSets.push(d); save();
    return HttpResponse.json(wOut(d), { status: 201, ...tag(d._rev) });
  }),
  http.get(`${B}/settings/weight-sets/:id`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    return HttpResponse.json(wOut(x), tag(x._rev));
  }),
  http.put(`${B}/settings/weight-sets/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be changed');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    const b = await body<WeightInput>(request);
    const errs = validateWeightInput(b); if (errs.length) return fields(...errs);
    // A draft may be saved while the totals are not 100; the preview reports it and the publish refuses it.
    x.activities = b.activities.map((a) => ({ code: a.code, name_en: a.name_en, name_ar: a.name_ar ?? null, weight: a.weight, items: (a.items ?? []).map((i) => ({ code: i.code, name_en: i.name_en, name_ar: i.name_ar ?? null, weight: i.weight, unit: i.unit ?? null, measure_rule: i.measure_rule ?? null, source: i.source ?? null })) }));
    Object.assign(x, { reason: b.reason.trim(), changed_by: me(), _rev: x._rev + 1 }); save();
    return HttpResponse.json(wOut(x), tag(x._rev));
  }),
  http.post(`${B}/settings/weight-sets/:id/preview`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be previewed');
    const errors = weightErrors(x), cur = C().weightSets.find((w) => w.code === x.code && w.is_active);
    const prog = x.code === 'project_status';
    return HttpResponse.json({
      valid: !errors.length, errors, progress_current_pct: prog && cur ? progress(cur) : null, progress_new_pct: prog && !errors.length ? progress(x) : null,
      ...(prog && cur ? { activities: x.activities.map((a) => ({ code: a.code, current_pct: contrib(cur.activities.find((c) => c.code === a.code)), new_pct: errors.length ? null : contrib(a) })) } : {}),
    });
  }),
  http.post(`${B}/settings/weight-sets/:id/publish`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be published');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ effective_date?: string; reason?: string } & Record<string, unknown>>(request);
    const prev = C().weightSets.find((w) => w.code === x.code && w.is_active);
    const errs = [...Object.keys(b).filter((k) => !['effective_date', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' })), ...((b.reason ?? '').trim().length < 3 ? [{ path: '/reason', code: 'required' }] : []),
      ...dateErrs(b.effective_date, 'weights', x.code), ...weightErrors(x).map(({ path, code, message }) => ({ path, code, message }))] as { path: string; code: string; message?: string }[];
    if (!errs.length && prev && JSON.stringify(wCanon(prev)) === JSON.stringify(wCanon(x))) errs.push({ path: '/', code: 'no_changes' });
    if (errs.length) return fields(...errs);
    const today = tripoliToday();
    if (prev) { prev.effective_to = b.effective_date!; if (b.effective_date! <= today) prev.is_active = false; }
    Object.assign(x, { status: 'published', is_active: b.effective_date! <= today, effective_from: b.effective_date!, reason: b.reason!.trim(), changed_by: me(), published_at: new Date().toISOString(), _rev: x._rev + 1 }); save();
    return HttpResponse.json({ weight_set: wOut(x), previous_set_id: prev?.id ?? null, recalculation_job_id: x.code === 'project_status' ? `job-${crypto.randomUUID().slice(0, 8)}` : null });
  }),

  // ------------------------------------------------------------------ freeze
  http.get(`${B}/settings/structural-freeze`, () => { const g = guard(); if (g) return g; return HttpResponse.json(C().freeze, tag(C().freeze.version)); }),
  http.put(`${B}/settings/structural-freeze`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const f = C().freeze, p = ver(request, f.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ starts_on?: string; ends_on?: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!b.starts_on) return fields({ path: '/starts_on', code: 'required' });
    if (!b.ends_on || b.ends_on < b.starts_on) return fields({ path: '/ends_on', code: 'before_start' });
    Object.assign(f, { active: true, starts_on: b.starts_on, ends_on: b.ends_on, lifted: false, lifted_at: null, lifted_by: null, lift_reason: null, version: f.version + 1 }); save();
    return HttpResponse.json(f, tag(f.version));
  }),
  http.post(`${B}/settings/structural-freeze/lift`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const f = C().freeze, p = ver(request, f.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ reason?: string; confirm_text?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.confirm_text === undefined) return fields({ path: '/confirm_text', code: 'required' });
    if (b.confirm_text !== 'structural-freeze') return problem(422, 'confirmation_mismatch', 'The typed confirmation does not match', { errors: [{ path: '/confirm_text', code: 'confirmation_mismatch' }] });
    if (f.lifted) return problem(409, 'invalid_transition', 'Already lifted');
    Object.assign(f, { active: false, lifted: true, lifted_at: new Date().toISOString(), lifted_by: me(), lift_reason: b.reason!.trim(), version: f.version + 1 }); save();
    return HttpResponse.json(f, tag(f.version));
  }),

  // ------------------------------------------------------------------ DLP and idle days
  http.get(`${B}/settings/dlp`, () => { const g = guard(); if (g) return g; return HttpResponse.json(C().dlp); }),
  http.post(`${B}/settings/dlp/versions`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ cw_months?: number; te_months?: number; effective_from?: string; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!int(b.cw_months, 0, 120)) errs.push({ path: '/cw_months', code: 'out_of_range' });
    if (!int(b.te_months, 0, 120)) errs.push({ path: '/te_months', code: 'out_of_range' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.effective_from ?? '')) errs.push({ path: '/effective_from', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const v = { version: C().dlp.current.version + 1, cw_months: b.cw_months!, te_months: b.te_months!, effective_from: b.effective_from!, reason: b.reason!.trim(), changed_by: me(), changed_at: new Date().toISOString() };
    C().dlp = { current: v, history: [v, ...C().dlp.history] }; save();
    return HttpResponse.json(v, { status: 201 });
  }),
  // 0.15.64 (W8 item 4, migration 0148): the defaults of the Display menu; read by every signed-in user, saved by an admin with a reason and If-Match
  http.get(`${B}/settings/table-display`, () => { const g = guard(); if (g) return g; return HttpResponse.json(TD(), tag(TD().version)); }),
  http.put(`${B}/settings/table-display`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, TD().version); if (p) return p;
    const b = await body<{ defaults?: Record<string, unknown>; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (k !== 'defaults' && k !== 'reason') errs.push({ path: `/${k}`, code: 'unknown_key' });
    const d = b.defaults ?? {};
    for (const k of Object.keys(d)) if (!['size', 'align', 'density', 'wrap', 'zebra', 'groupbar', 'select_all_max'].includes(k)) errs.push({ path: `/defaults/${k}`, code: 'unknown_key' });
    for (const k of Object.keys(d)) if (!['size', 'align', 'density', 'wrap', 'zebra', 'groupbar', 'rangeedit'].includes(k)) errs.push({ path: `/defaults/${k}`, code: 'unknown_key' });
    if (!['sm', 'md', 'lg'].includes(String(d.size))) errs.push({ path: '/defaults/size', code: 'invalid' });
    if (!['start', 'center', 'end'].includes(String(d.align))) errs.push({ path: '/defaults/align', code: 'invalid' });
    if (!['compact', 'normal', 'comfortable'].includes(String(d.density))) errs.push({ path: '/defaults/density', code: 'invalid' });
    if (typeof d.wrap !== 'boolean') errs.push({ path: '/defaults/wrap', code: 'invalid' });
    if (typeof d.zebra !== 'boolean') errs.push({ path: '/defaults/zebra', code: 'invalid' });
    if (d.groupbar !== undefined && typeof d.groupbar !== 'boolean') errs.push({ path: '/defaults/groupbar', code: 'invalid' });
    if (d.select_all_max !== undefined && !(Number.isInteger(d.select_all_max) && Number(d.select_all_max) >= 100 && Number(d.select_all_max) <= 5000)) errs.push({ path: '/defaults/select_all_max', code: 'invalid' });
    if (d.rangeedit !== undefined && typeof d.rangeedit !== 'boolean') errs.push({ path: '/defaults/rangeedit', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    C().tableDisplay = { defaults: d as TableDisplaySetting['defaults'], version: TD().version + 1, updated_by: me(), updated_at: new Date().toISOString() }; save();
    return HttpResponse.json(TD(), tag(TD().version));
  }),
  // 0.15.5073 (FT-32 PART 2, migrations 9401 and 9402): the approval workflow and the release records of the App Marketplace.
  http.get(`${B}/settings/marketplace/approvals`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(mpaSettings, tag(mpaSettings.version)); }),
  http.put(`${B}/settings/marketplace/approvals`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, mpaSettings.version); if (p) return p;
    const b = await body<{ request_ttl_days?: number; alerts?: boolean; retention_days?: number; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!int(b.request_ttl_days, 1, 365)) errs.push({ path: '/request_ttl_days', code: 'out_of_range' });
    if (typeof b.alerts !== 'boolean') errs.push({ path: '/alerts', code: 'required' });
    if (!int(b.retention_days, 30, 3650)) errs.push({ path: '/retention_days', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    mpaSettings = { request_ttl_days: b.request_ttl_days!, alerts: b.alerts!, retention_days: b.retention_days!, version: mpaSettings.version + 1 };
    return HttpResponse.json(mpaSettings, tag(mpaSettings.version));
  }),
  http.get(`${B}/settings/marketplace/requests`, () => { const g = needAdmin(); if (g) return g; mpaExpire(); return HttpResponse.json([...mpaReqs].reverse()); }),
  http.post(`${B}/settings/marketplace/requests`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ card_key?: string; action?: string; note?: string | null; release_id?: string | null }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!/^[a-z]+:[a-z0-9_.-]{1,79}$/.test(b.card_key ?? '')) errs.push({ path: '/card_key', code: 'invalid' });
    if (!['install', 'remove', 'suspend', 'resume', 'rollback'].includes(b.action ?? '')) errs.push({ path: '/action', code: 'invalid' });
    if (b.action === 'rollback' && !b.release_id) errs.push({ path: '/release_id', code: 'required' });
    if (errs.length) return fields(...errs);
    const open = mpaReqs.find((r) => r.status === 'open' && r.requested_by === mpaMe() && r.card_key === b.card_key && r.action === b.action);
    if (open) return HttpResponse.json({ id: open.id });
    const now = Date.now();
    const rec: MpaReq = { id: crypto.randomUUID(), card_key: b.card_key!, action: b.action!, release_id: b.release_id ?? null, requested_by: mpaMe(), requester_name: viewer()!.name, note: b.note ?? null, status: 'open', created_at: new Date(now).toISOString(), expires_at: new Date(now + mpaSettings.request_ttl_days * 86400000).toISOString(), decided_by: null, decider_name: null, decided_at: null, decision_reason: null, applied_by: null, applier_name: null, applied_at: null, row_version: 1 };
    mpaReqs.push(rec);
    return HttpResponse.json({ id: rec.id });
  }),
  http.post(`${B}/settings/marketplace/requests/:id/withdraw`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = mpaReqs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The request does not exist.');
    if (r.requested_by !== mpaMe()) return problem(403, 'action_forbidden', 'Only the requester withdraws.');
    if (r.status !== 'open') return problem(409, 'invalid_transition', 'Only an open request can be withdrawn.');
    Object.assign(r, { status: 'withdrawn', decided_by: mpaMe(), decider_name: viewer()!.name, decided_at: new Date().toISOString(), row_version: r.row_version + 1 });
    return HttpResponse.json({ ok: true });
  }),
  http.put(`${B}/settings/marketplace/requests/:id/decision`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const r = mpaReqs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The request does not exist.');
    const p = ver(request, r.row_version); if (p) return p;
    const b = await body<{ approve?: boolean; reason?: string }>(request);
    if (typeof b.approve !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (r.status !== 'open') return problem(409, 'invalid_transition', 'The request was already decided.');
    if (r.requested_by === mpaMe()) return problem(409, 'invalid_transition', 'The requester may not decide an own request.');
    Object.assign(r, { status: b.approve ? 'approved' : 'declined', decided_by: mpaMe(), decider_name: viewer()!.name, decided_at: new Date().toISOString(), decision_reason: b.reason!.trim(), row_version: r.row_version + 1 });
    return HttpResponse.json({ id: r.id, status: r.status, row_version: r.row_version }, tag(r.row_version));
  }),
  http.post(`${B}/settings/marketplace/requests/:id/apply`, ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const r = mpaReqs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The request does not exist.');
    const p = ver(request, r.row_version); if (p) return p;
    if (r.status !== 'approved') return problem(409, 'invalid_transition', 'Only an approved request can be applied.');
    if (r.requested_by === mpaMe()) return problem(409, 'invalid_transition', 'The requester may not apply an own request.');
    if (r.decided_by === mpaMe()) return problem(409, 'invalid_transition', 'The approver may not apply an own decision.');
    if (r.action === 'rollback') {
      const rel = mpaRels.find((x) => x.id === r.release_id);
      if (!rel) return problem(404, 'not_found', 'The rollback target release does not exist.');
      if (rel.card_key !== r.card_key) return fields({ path: '/release_id', code: 'invalid' });
      const why = mpaCompat(rel);
      if (why.length) return fields({ path: '/release_id', code: 'incompatible' });
    }
    Object.assign(r, { status: 'applied', applied_by: mpaMe(), applier_name: viewer()!.name, applied_at: new Date().toISOString(), row_version: r.row_version + 1 });
    return HttpResponse.json({ id: r.id, status: 'applied', row_version: r.row_version }, tag(r.row_version));
  }),
  http.get(`${B}/settings/marketplace/releases`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(mpaRels.map(mpaRelView)); }),
  http.post(`${B}/settings/marketplace/releases`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Partial<MpaRel> & { reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!/^[a-z]+:[a-z0-9_.-]{1,79}$/.test(b.card_key ?? '')) errs.push({ path: '/card_key', code: 'invalid' });
    if (!(b.version ?? '').trim()) errs.push({ path: '/version', code: 'required' });
    if (!['scan_pending', 'scan_pass', 'scan_fail'].includes(b.scan_status ?? '')) errs.push({ path: '/scan_status', code: 'invalid' });
    if (b.scan_status === 'scan_pass' && (!(b.fingerprint ?? '').trim() || !(b.scan_result ?? '').trim() || !b.scanned_at || Date.parse(b.scanned_at) > Date.now())) errs.push({ path: '/scan_status', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (mpaRels.some((x) => x.card_key === b.card_key && x.version === b.version)) return problem(409, 'duplicate', 'That version is already recorded.');
    const rec: MpaRel = { id: crypto.randomUUID(), card_key: b.card_key!, version: b.version!, fingerprint: b.fingerprint ?? null, compat_min: b.compat_min ?? null, compat_max: b.compat_max ?? null, changelog_en: b.changelog_en ?? null, changelog_ar: b.changelog_ar ?? null, scan_status: b.scan_status!, scan_result: b.scan_result ?? null, scanned_at: b.scanned_at ?? null, depends_on: b.depends_on ?? [], conflicts: b.conflicts ?? [], enabled: false, released_by_name: viewer()!.name, released_at: new Date().toISOString(), row_version: 1 };
    mpaRels.push(rec);
    return HttpResponse.json({ id: rec.id });
  }),
  http.put(`${B}/settings/marketplace/releases/:id/enabled`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const r = mpaRels.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The release does not exist.');
    const p = ver(request, r.row_version); if (p) return p;
    const b = await body<{ enabled?: boolean; reason?: string }>(request);
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.enabled && mpaCompat(r).length) return fields({ path: '/enabled', code: 'incompatible' });
    r.enabled = b.enabled; r.row_version += 1;
    return HttpResponse.json({ id: r.id, enabled: r.enabled, row_version: r.row_version }, tag(r.row_version));
  }),
  // 0.15.102 (migration 0196): the interface features; read by every signed-in user, saved by an admin with a reason and If-Match
  http.get(`${B}/settings/ui-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(UF(), tag(UF().version)); }),
  http.put(`${B}/settings/ui-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, UF().version); if (p) return p;
    const b = await body<{ sections?: Record<string, Record<string, unknown>>; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (k !== 'sections' && k !== 'reason') errs.push({ path: `/${k}`, code: 'unknown_key' });
    const sec = b.sections ?? {};
    const oneOf = (o: Record<string, unknown>, path: string, k: string, list: string[]) => { if (!list.includes(String(o[k]))) errs.push({ path: `${path}/${k}`, code: 'invalid' }); };
    for (const [name, o] of Object.entries(sec)) {
      const path = `/sections/${name}`;
      if (name === 'avatars') {
        for (const k of Object.keys(o)) if (!['style', 'shape', 'palette', 'in_lists'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        oneOf(o, path, 'style', ['initials', 'gradient', 'geometric', 'none']); oneOf(o, path, 'shape', ['circle', 'rounded']); oneOf(o, path, 'palette', ['brand', 'varied']);
        if (typeof o.in_lists !== 'boolean') errs.push({ path: `${path}/in_lists`, code: 'invalid' });
      } else if (name === 'new_badge') {
        for (const k of Object.keys(o)) if (!['enabled', 'days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        if (!Number.isInteger(o.days)) errs.push({ path: `${path}/days`, code: 'invalid' });
        else if ((o.days as number) < 1 || (o.days as number) > 90) errs.push({ path: `${path}/days`, code: 'out_of_range' });
      } else if (name === 'inbox') {
        for (const k of Object.keys(o)) if (!['tabs_enabled', 'default_tab', 'priority_kinds'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.tabs_enabled !== 'boolean') errs.push({ path: `${path}/tabs_enabled`, code: 'invalid' });
        oneOf(o, path, 'default_tab', ['all', 'priority', 'mentions', 'tasks', 'approvals', 'system']);
        const kinds = ['mention', 'followed_change', 'task_assigned', 'task_returned', 'task_rejected', 'task_approved', 'approval_due', 'reassigned', 'absence_alert', 'idle_task_alert', 'no_holder', 'system'];
        if (!Array.isArray(o.priority_kinds) || o.priority_kinds.some((x) => !kinds.includes(String(x)))) errs.push({ path: `${path}/priority_kinds`, code: 'invalid' });
      } else if (name === 'panel') {
        for (const k of Object.keys(o)) if (!['mode', 'width', 'show_tabs'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        oneOf(o, path, 'mode', ['popover', 'side_panel']); oneOf(o, path, 'width', ['narrow', 'medium', 'wide']);
        if (typeof o.show_tabs !== 'boolean') errs.push({ path: `${path}/show_tabs`, code: 'invalid' });
      } else if (name === 'view_pills') {
        for (const k of Object.keys(o)) if (k !== 'enabled') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
      } else if (name === 'unsaved_guard') {
        const keys = ['enabled', 'settings', 'dialogs', 'drawers', 'inline', 'composers', 'navigation', 'pages'];
        for (const k of Object.keys(o)) if (!keys.includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        for (const k of keys) if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: o[k] === undefined ? 'required' : 'invalid' });
      } else if (name === 'data_hub') {
        for (const k of Object.keys(o)) if (!['widgets', 'badge', 'default_view', 'change_days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.badge !== 'boolean') errs.push({ path: `${path}/badge`, code: 'invalid' });
        if (o.change_days !== undefined) {
          if (typeof o.change_days !== 'number' || !Number.isInteger(o.change_days)) errs.push({ path: `${path}/change_days`, code: 'invalid' });
          else if ((o.change_days as number) < 7 || (o.change_days as number) > 365) errs.push({ path: `${path}/change_days`, code: 'out_of_range' });
        }
        const w = o.widgets as Record<string, unknown> | undefined;
        if (!w || typeof w !== 'object') errs.push({ path: `${path}/widgets`, code: 'invalid' });
        else for (const k of Object.keys(w)) {
          if (!['quick_bar', 'batches', 'template_changes', 'recent', 'health', 'admin'].includes(k)) errs.push({ path: `${path}/widgets/${k}`, code: 'unknown_key' });
          else if (typeof w[k] !== 'boolean') errs.push({ path: `${path}/widgets/${k}`, code: 'invalid' });
        }
        const v = o.default_view as Record<string, unknown> | undefined;
        if (!v || typeof v !== 'object') errs.push({ path: `${path}/default_view`, code: 'invalid' });
        else for (const k of Object.keys(v)) {
          if (!['templates', 'uploads', 'exports', 'master_import'].includes(k)) errs.push({ path: `${path}/default_view/${k}`, code: 'unknown_key' });
          else if (!['cards', 'rows', 'table', 'compact'].includes(String(v[k]))) errs.push({ path: `${path}/default_view/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_number_format') {
        for (const k of Object.keys(o)) {
          if (!['grouping', 'arabic_digits'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_empty_state') {
        for (const k of Object.keys(o)) {
          if (!['na_label', 'empty_actions'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_default_filter') {
        for (const k of Object.keys(o)) {
          if (!['enabled', 'banner'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_compare_all') {
        for (const k of Object.keys(o)) {
          if (!['all_cards', 'remember'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_keyboard') {
        for (const k of Object.keys(o)) {
          if (!['card_keys', 'still'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }

      } else if (name === 'calendar_feed') {
        for (const k of Object.keys(o)) {
          if (!['dlp_end', 'tool_calibration', 'meeting', 'field_trip', 'vehicle_due', 'pm_due'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'time_tracking') {
        for (const k of Object.keys(o)) if (!['enabled', 'allow_timer', 'billable_flag', 'require_note', 'max_hours_per_day', 'week_start', 'lock_days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        for (const k of ['enabled', 'allow_timer', 'billable_flag', 'require_note'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        if (o.max_hours_per_day !== undefined && (!Number.isInteger(o.max_hours_per_day) || (o.max_hours_per_day as number) < 1 || (o.max_hours_per_day as number) > 24)) errs.push({ path: `${path}/max_hours_per_day`, code: 'out_of_range' });
        if (o.lock_days !== undefined && (!Number.isInteger(o.lock_days) || (o.lock_days as number) < 0 || (o.lock_days as number) > 30)) errs.push({ path: `${path}/lock_days`, code: 'out_of_range' });
        if (o.week_start !== undefined) oneOf(o, path, 'week_start', ['sat', 'sun', 'mon']);

      } else if (name === 'dash_print') {
        for (const k of Object.keys(o)) {
          if (!['filter_header', 'card_csv'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'due_dates') {
        const bools = ['enabled', 'snag', 'issue', 'risk', 'meeting_action', 'document'];
        for (const k of Object.keys(o)) {
          if (bools.includes(k)) { if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (k === 'lead_days') { if (!Array.isArray(o[k]) || (o[k] as unknown[]).length > 6 || !(o[k] as unknown[]).every((v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 90)) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
        }
      } else if (name === 'acceptance') {
        const bools = ['fail_opens_snag', 'gate_requires_pass', 'pass_rate_in_report'];
        for (const k of Object.keys(o)) {
          if (bools.includes(k)) { if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (['snag_type_id', 'snag_severity'].includes(k)) { if (typeof o[k] !== 'string') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (k === 'snag_scope') { if (o[k] !== 'CW' && o[k] !== 'TE') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (k === 'gate_codes') { if (!Array.isArray(o[k]) || (o[k] as unknown[]).length > 20 || (o[k] as unknown[]).some((c) => typeof c !== 'string' || !/^[A-Za-z0-9_.-]{1,30}$/.test(c))) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (['pass_rate_amber', 'pass_rate_red'].includes(k)) { if (!Number.isInteger(o[k]) || (o[k] as number) < 0 || (o[k] as number) > 100) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        }
      } else if (name === 'row_quick') {
        for (const k of Object.keys(o)) {
          if (!['hover_actions', 'add_key'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'field_pwa') {
        for (const k of Object.keys(o)) if (!['enabled', 'cache_hours', 'max_queue', 'max_photo_mb', 'sync_seconds', 'show_distance', 'distance_unit', 'conflict_enabled', 'conflict_auto_merge', 'conflict_manual_fields', 'conflict_attachment_fields', 'conflict_keep_both', 'conflict_notify_owner', 'conflict_max_retries', 'conflict_backoff_base_seconds', 'conflict_backoff_cap_seconds'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        for (const k of ['conflict_enabled', 'conflict_auto_merge', 'conflict_keep_both', 'conflict_notify_owner'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        for (const k of ['conflict_manual_fields', 'conflict_attachment_fields'] as const) if (o[k] !== undefined && (!Array.isArray(o[k]) || (o[k] as unknown[]).length > 200 || (o[k] as unknown[]).some((e) => typeof e !== 'string' || e.length > 200))) errs.push({ path: `${path}/${k}`, code: 'invalid' });
        for (const [k, lo, hi] of [['conflict_max_retries', 0, 50], ['conflict_backoff_base_seconds', 1, 86400], ['conflict_backoff_cap_seconds', 1, 604800]] as const) if (o[k] !== undefined && (!Number.isInteger(o[k]) || (o[k] as number) < lo || (o[k] as number) > hi)) errs.push({ path: `${path}/${k}`, code: 'invalid' });
        if (o.show_distance !== undefined && typeof o.show_distance !== 'boolean') errs.push({ path: `${path}/show_distance`, code: 'invalid' });
        if (o.distance_unit !== undefined && o.distance_unit !== 'km' && o.distance_unit !== 'mi') errs.push({ path: `${path}/distance_unit`, code: 'invalid' });
        for (const [k, lo, hi] of [['cache_hours', 1, 168], ['max_queue', 5, 200], ['max_photo_mb', 1, 25], ['sync_seconds', 15, 600]] as const) {
          const n = o[k];
          if (typeof n !== 'number' || !Number.isInteger(n) || n < lo || n > hi) errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'map') {
        for (const k of Object.keys(o)) if (!['enabled', 'tile_url', 'min_zoom', 'max_zoom', 'attribution', 'center_lat', 'center_lon', 'default_zoom', 'weather_mode', 'weather_note_en', 'weather_note_ar', 'route_link_url', 'tile_source', 'google_enabled', 'google_layer', 'geocoding_provider', 'google_region', 'gis_enabled', 'gis_provider', 'gis_layers_visible', 'gis_cluster_radius_px', 'gis_geofence_radius_m', 'gis_field_collection_enabled', 'gis_offline_enabled', 'gis_require_geofence', 'gis_max_accuracy_m', 'gis_notify_on_collection', 'gis_ai_draft_enabled', 'gis_route_max_stops'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        if (typeof o.tile_url !== 'string' || !isSafeTileTemplate(o.tile_url)) errs.push({ path: `${path}/tile_url`, code: 'invalid' });
        if (o.route_link_url !== undefined && (typeof o.route_link_url !== 'string' || (o.route_link_url !== '' && (!/^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~%/{}?=&,+:@!-]*)?$/.test(o.route_link_url) || !o.route_link_url.includes('{points}'))))) errs.push({ path: `${path}/route_link_url`, code: 'invalid' });
        for (const k of ['min_zoom', 'max_zoom', 'default_zoom'] as const) { const n = o[k]; if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 19) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
        if (typeof o.min_zoom === 'number' && typeof o.max_zoom === 'number' && o.max_zoom < o.min_zoom) errs.push({ path: `${path}/max_zoom`, code: 'out_of_range' });
        if (typeof o.attribution !== 'string' || o.attribution.length > 200) errs.push({ path: `${path}/attribution`, code: 'invalid' });
        if (typeof o.center_lat !== 'number' || o.center_lat < -85 || o.center_lat > 85) errs.push({ path: `${path}/center_lat`, code: 'invalid' });
        if (typeof o.center_lon !== 'number' || o.center_lon < -180 || o.center_lon > 180) errs.push({ path: `${path}/center_lon`, code: 'invalid' });
        if (!['off', 'manual', 'forecast'].includes(o.weather_mode as string)) errs.push({ path: `${path}/weather_mode`, code: 'invalid' });
        if (typeof o.weather_note_en !== 'string' || o.weather_note_en.length > 500) errs.push({ path: `${path}/weather_note_en`, code: 'invalid' });
        if (typeof o.weather_note_ar !== 'string' || o.weather_note_ar.length > 500) errs.push({ path: `${path}/weather_note_ar`, code: 'invalid' });
        oneOf(o, path, 'tile_source', ['self_hosted', 'google']);
        oneOf(o, path, 'google_layer', ['roadmap', 'satellite']);
        oneOf(o, path, 'geocoding_provider', ['none', 'google']);
        if (typeof o.google_enabled !== 'boolean') errs.push({ path: `${path}/google_enabled`, code: 'invalid' });
        if (typeof o.google_region !== 'string' || (o.google_region !== '' && !/^[A-Za-z]{2}$/.test(o.google_region))) errs.push({ path: `${path}/google_region`, code: 'invalid' });
        if ((o.tile_source === 'google' || o.geocoding_provider === 'google') && o.google_enabled !== true) errs.push({ path: `${path}/google_enabled`, code: 'invalid' });
        // 0.15.12308 (migration 12308): the GIS layer keys are optional in a stored section; when present they are checked exactly as the database checks them.
        for (const k of ['gis_enabled', 'gis_field_collection_enabled', 'gis_offline_enabled', 'gis_require_geofence', 'gis_notify_on_collection', 'gis_ai_draft_enabled'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        if (o.gis_provider !== undefined && o.gis_provider !== 'osm' && o.gis_provider !== 'google') errs.push({ path: `${path}/gis_provider`, code: 'invalid' });
        if (o.gis_provider === 'google' && o.google_enabled !== true) errs.push({ path: `${path}/gis_provider`, code: 'invalid' });
        if (o.gis_layers_visible !== undefined && (!Array.isArray(o.gis_layers_visible) || o.gis_layers_visible.length > 50 || o.gis_layers_visible.some((e) => typeof e !== 'string' || e.length > 60))) errs.push({ path: `${path}/gis_layers_visible`, code: 'invalid' });
        for (const [k, lo, hi] of [['gis_cluster_radius_px', 0, 200], ['gis_geofence_radius_m', 10, 100000], ['gis_max_accuracy_m', 1, 10000], ['gis_route_max_stops', 1, 200]] as const) if (o[k] !== undefined && (!Number.isInteger(o[k]) || (o[k] as number) < lo || (o[k] as number) > hi)) errs.push({ path: `${path}/${k}`, code: 'invalid' });
      } else if (name === 'derived_dates') {
        for (const k of Object.keys(o)) {
          if (!['warranty_end', 'equipment_next_due', 'equipment_interval_months', 'template_tokens'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (k === 'equipment_interval_months') { if (!Number.isInteger(o[k]) || (o[k] as number) < 1 || (o[k] as number) > 120) errs.push({ path: `${path}/${k}`, code: 'out_of_range' }); }
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'comment_engine') {
        for (const k of Object.keys(o)) {
          if (k !== 'enabled') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'field_registers') {
        for (const k of Object.keys(o)) if (k !== 'keys') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        const ks = o.keys;
        if (ks !== undefined && (!Array.isArray(ks) || ks.length > 20 || ks.some((x) => typeof x !== 'string' || !/^[a-z0-9_]{2,40}$/.test(x)))) errs.push({ path: `${path}/keys`, code: 'invalid' });
      } else if (name === 'triage') {
        for (const key of Object.keys(o)) if (!['keys', 'later', 'group', 'bulk_confirm'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        if (o.keys !== undefined && typeof o.keys !== 'boolean') errs.push({ path: `${path}/keys`, code: 'invalid' });
        if (o.later !== undefined && !['tomorrow', 'next_sunday', 'in_a_week'].includes(o.later as string)) errs.push({ path: `${path}/later`, code: 'invalid' });
        if (o.bulk_confirm !== undefined && (!Number.isInteger(o.bulk_confirm) || (o.bulk_confirm as number) < 2 || (o.bulk_confirm as number) > 500)) errs.push({ path: `${path}/bulk_confirm`, code: 'out_of_range' });
        if (o.group !== undefined && !['none', 'record', 'kind'].includes(o.group as string)) errs.push({ path: `${path}/group`, code: 'invalid' });
      } else if (name === 'notify_bundle') {
        for (const key of Object.keys(o)) if (!['enabled', 'min_count', 'window_hours', 'mark_all_on_open'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'mark_all_on_open']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { min_count: [2, 20], window_hours: [1, 168] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
      } else if (name === 'contractor_watch') {
        const bools = ['enabled', 'include_expiring', 'include_missing', 'show_ok'];
        for (const key of Object.keys(o)) if (![...bools, 'min_score', 'min_late_tasks'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of bools) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        if (o.min_score !== undefined && (!Number.isInteger(o.min_score) || (o.min_score as number) < 0 || (o.min_score as number) > 100)) errs.push({ path: `${path}/min_score`, code: 'out_of_range' });
        if (o.min_late_tasks !== undefined && (!Number.isInteger(o.min_late_tasks) || (o.min_late_tasks as number) < 0 || (o.min_late_tasks as number) > 1000)) errs.push({ path: `${path}/min_late_tasks`, code: 'out_of_range' });
      } else if (name === 'cpm') {
        for (const key of Object.keys(o)) if (!['enabled', 'show_float', 'near_days', 'deadline', 'deadline_offset_days', 'min_duration_days'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'show_float']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        if (o.deadline !== undefined && !['baseline', 'none'].includes(o.deadline as string)) errs.push({ path: `${path}/deadline`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { near_days: [0, 90], min_duration_days: [0, 30], deadline_offset_days: [-365, 365] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
      } else if (name === 'pmo_wbs') {
        for (const key of Object.keys(o)) if (!['enabled', 'levelling_enabled', 'near_days', 'max_moves', 'horizon_weeks'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'levelling_enabled']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { near_days: [0, 30], max_moves: [1, 100], horizon_weeks: [1, 26] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
      } else if (name === 'field_first') {
        for (const key of Object.keys(o)) if (!['tab_bar', 'pull_refresh', 'one_hand'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['tab_bar', 'pull_refresh', 'one_hand']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
      } else if (name === 'my_day') {
        for (const k of Object.keys(o)) if (!['enabled', 'change_days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.enabled !== undefined && typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        if (o.change_days !== undefined && (!Number.isInteger(o.change_days) || (o.change_days as number) < 1 || (o.change_days as number) > 30)) errs.push({ path: `${path}/change_days`, code: 'out_of_range' });
      } else if (name === 'finance_hub') {
        for (const k of Object.keys(o)) if (!['widgets', 'settle_warn_days', 'aging_days', 'match_tolerance_pct', 'block_payment'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.match_tolerance_pct !== undefined && (typeof o.match_tolerance_pct !== 'number' || o.match_tolerance_pct < 0 || o.match_tolerance_pct > 100)) errs.push({ path: `${path}/match_tolerance_pct`, code: 'invalid' });
        if (o.block_payment !== undefined && typeof o.block_payment !== 'boolean') errs.push({ path: `${path}/block_payment`, code: 'invalid' });
        const w = o.widgets as Record<string, unknown> | undefined;
        if (!w || typeof w !== 'object') errs.push({ path: `${path}/widgets`, code: 'invalid' });
        else for (const k of Object.keys(w)) {
          if (!['advances', 'invoices', 'controls', 'quick_links', 'templates', 'outstanding'].includes(k)) errs.push({ path: `${path}/widgets/${k}`, code: 'unknown_key' });
          else if (typeof w[k] !== 'boolean') errs.push({ path: `${path}/widgets/${k}`, code: 'invalid' });
        }
        if (!Number.isInteger(o.settle_warn_days)) errs.push({ path: `${path}/settle_warn_days`, code: 'invalid' });
        else if ((o.settle_warn_days as number) < 1 || (o.settle_warn_days as number) > 365) errs.push({ path: `${path}/settle_warn_days`, code: 'out_of_range' });
        const a = o.aging_days;
        if (!Array.isArray(a) || a.length < 2 || a.length > 6 || !a.every((x) => Number.isInteger(x) && x >= 1 && x <= 365) || a.some((x, i) => i > 0 && (a[i - 1] as number) >= (x as number))) errs.push({ path: `${path}/aging_days`, code: 'invalid' });
      } else if (name === 'polling') {
        for (const k of Object.keys(o)) if (!['menu_seconds', 'presence_seconds', 'data_hub_seconds'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        for (const k of ['menu_seconds', 'presence_seconds', 'data_hub_seconds'] as const) {
          const n = o[k];
          if (n === undefined) continue;
          if (typeof n !== 'number' || !Number.isInteger(n)) errs.push({ path: `${path}/${k}`, code: 'invalid' });
          else if (n < 5 || n > 600) errs.push({ path: `${path}/${k}`, code: 'out_of_range' });
        }
      } else if (name === 'records') {
        for (const k of Object.keys(o)) if (k !== 'recent_max') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.recent_max !== undefined) {
          if (typeof o.recent_max !== 'number' || !Number.isInteger(o.recent_max)) errs.push({ path: `${path}/recent_max`, code: 'invalid' });
          else if ((o.recent_max as number) < 1 || (o.recent_max as number) > 50) errs.push({ path: `${path}/recent_max`, code: 'out_of_range' });
        }
      } else if (name === 'site_hub') {
        for (const k of Object.keys(o)) if (!['pinned', 'scopes', 'default_scopes', 'hidden_cols', 'names'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.pinned !== undefined) {
          if (typeof o.pinned !== 'number' || !Number.isInteger(o.pinned) || o.pinned < 0) errs.push({ path: `${path}/pinned`, code: 'invalid' });
          else if (o.pinned > 6) errs.push({ path: `${path}/pinned`, code: 'out_of_range' });
        }
        for (const lk of ['scopes', 'default_scopes'] as const) {
          const v = o[lk];
          if (v === undefined) continue;
          if (!Array.isArray(v)) errs.push({ path: `${path}/${lk}`, code: 'invalid' });
          else if (v.length > 20) errs.push({ path: `${path}/${lk}`, code: 'out_of_range' });
          else if (v.some((x) => typeof x !== 'string' || !/^[a-z][a-z0-9_]{0,40}$/.test(x)) || new Set(v).size !== v.length) errs.push({ path: `${path}/${lk}`, code: 'invalid' });
        }
        if (o.hidden_cols !== undefined) {
          const v = o.hidden_cols;
          if (!Array.isArray(v)) errs.push({ path: `${path}/hidden_cols`, code: 'invalid' });
          else if (v.length > 400) errs.push({ path: `${path}/hidden_cols`, code: 'out_of_range' });
          else if (v.some((x) => typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > 9999)) errs.push({ path: `${path}/hidden_cols`, code: 'invalid' });
        }
        if (o.names !== undefined) {
          const v = o.names as { key?: unknown; en?: unknown; ar?: unknown }[];
          const norm = (x: unknown) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
          const badName = (x: { key?: unknown; en?: unknown; ar?: unknown }) => !x || typeof x !== 'object' || Array.isArray(x)
            || Object.keys(x).some((k) => !['key', 'en', 'ar'].includes(k)) || typeof x.key !== 'string' || !/^[a-z][a-z0-9_]{0,40}$/.test(x.key)
            || typeof x.en !== 'string' || x.en.trim().length < 1 || x.en.trim().length > 60
            || typeof x.ar !== 'string' || x.ar.trim().length < 1 || x.ar.trim().length > 60;
          if (!Array.isArray(v)) errs.push({ path: `${path}/names`, code: 'invalid' });
          else if (v.length > 20) errs.push({ path: `${path}/names`, code: 'out_of_range' });
          else if (v.some(badName) || v.filter((x) => x.key === 'hub').length !== 1
            || new Set(v.map((x) => x.key)).size !== v.length
            || new Set(v.map((x) => norm(x.en))).size !== v.length
            || new Set(v.map((x) => norm(x.ar))).size !== v.length) errs.push({ path: `${path}/names`, code: 'invalid' });
        }
      } else if (name === 'charts') {
        for (const k of Object.keys(o)) if (k !== 'tones') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        const tn = o.tones;
        if (tn !== undefined) {
          if (!Array.isArray(tn) || tn.some((x) => typeof x !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(x))) errs.push({ path: `${path}/tones`, code: 'invalid' });
          else if (tn.length < 4 || tn.length > 12) errs.push({ path: `${path}/tones`, code: 'out_of_range' });
        }
      } else if (name === 'contract_lifecycle') {
        // 0.15.9636 (PMO-12): the contract lifecycle thresholds (Settings > Screens > Contract lifecycle).
        for (const key of Object.keys(o)) if (!['enabled', 'expiry_warn_days', 'renewal_warn_days', 'critical_days', 'default_currency', 'amendment_approval_levels', 'require_reason'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'require_reason']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { expiry_warn_days: [1, 365], renewal_warn_days: [1, 365], critical_days: [0, 90], amendment_approval_levels: [1, 3] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
        if (o.default_currency !== undefined && (typeof o.default_currency !== 'string' || !/^[A-Z]{3}$/.test(o.default_currency))) errs.push({ path: `${path}/default_currency`, code: 'invalid' });
      } else if (name === 'quality_capa') {
        // 0.15.11990: quality failure -> NCR -> CAPA settings (ui.features section quality_capa, seed in uiFeatures.ts).
        const keys = ['enabled', 'ncr_severities', 'sla_days', 'critical_blocks_acceptance', 'independent_reviewer', 'effectiveness_days', 'recheck_required', 'overdue_escalation_days', 'recurrence_escalation_count', 'ai_draft_enabled', 'initiation'];
        for (const key of Object.keys(o)) if (!keys.includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'critical_blocks_acceptance', 'independent_reviewer', 'recheck_required', 'ai_draft_enabled']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        if (o.ncr_severities !== undefined && (!Array.isArray(o.ncr_severities) || o.ncr_severities.some((x) => typeof x !== 'string' || !x.trim()))) errs.push({ path: `${path}/ncr_severities`, code: 'invalid' });
        const sla = o.sla_days as Record<string, unknown> | undefined;
        if (sla !== undefined && (typeof sla !== 'object' || sla === null || Array.isArray(sla) || Object.values(sla).some((v) => !Number.isInteger(v) || (v as number) < 0 || (v as number) > 3650))) errs.push({ path: `${path}/sla_days`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { effectiveness_days: [0, 3650], overdue_escalation_days: [0, 3650], recurrence_escalation_count: [1, 100] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
        const ini = o.initiation as Record<string, unknown> | undefined;
        if (ini !== undefined) {
          if (typeof ini !== 'object' || ini === null || Array.isArray(ini)) errs.push({ path: `${path}/initiation`, code: 'invalid' });
          else {
            const ikeys = ['enabled', 'plan_required', 'min_acceptance_criteria', 'min_qc_checkpoints', 'require_measurable_criteria', 'require_independent_effectiveness_reviewer', 'ai_draft_enabled', 'notify_on_blocked'];
            for (const key of Object.keys(ini)) if (!ikeys.includes(key)) errs.push({ path: `${path}/initiation/${key}`, code: 'unknown_key' });
            for (const key of ['enabled', 'plan_required', 'require_measurable_criteria', 'require_independent_effectiveness_reviewer', 'ai_draft_enabled', 'notify_on_blocked']) if (ini[key] !== undefined && typeof ini[key] !== 'boolean') errs.push({ path: `${path}/initiation/${key}`, code: 'invalid' });
            for (const key of ['min_acceptance_criteria', 'min_qc_checkpoints']) if (ini[key] !== undefined && (!Number.isInteger(ini[key]) || (ini[key] as number) < 0 || (ini[key] as number) > 100)) errs.push({ path: `${path}/initiation/${key}`, code: 'out_of_range' });
          }
        }
      } else errs.push({ path, code: 'unknown_key' });
    }
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    C().uiFeatures = { sections: { ...UF().sections, ...sec } as UiFeaturesSetting['sections'], version: UF().version + 1, updated_by: me(), updated_at: new Date().toISOString() }; save();
    return HttpResponse.json(UF(), tag(UF().version));
  }),
  // 0.15.9635 (migration 9635): Google Maps as a settings option (status, geocoding, the write-only API key)
  http.get(`${B}/maps/google/status`, () => {
    const g = guard(); if (g) return g;
    const m = (UF().sections as unknown as Record<string, Record<string, unknown>>).map ?? {};
    const enabled = m.google_enabled === true;
    const available = enabled && mapGoogleKey;
    return HttpResponse.json({ available, enabled, key_configured: mapGoogleKey, tile_source: m.tile_source ?? 'self_hosted', google_layer: m.google_layer ?? 'roadmap', geocoding: available && m.geocoding_provider === 'google', region: m.google_region ?? '' });
  }),
  http.get(`${B}/maps/google/geocode`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams.get('q') ?? '';
    if (q.trim() === '') return problem(422, 'validation_failed', 'An address.');
    return HttpResponse.json({ results: [{ lat: 32.9, lon: 13.2, label: 'Tripoli, Libya', place_id: 'mock-tripoli' }] });
  }),
  http.get(`${B}/settings/map-google-key`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ key_configured: mapGoogleKey, version: mapGoogleKeyVersion }, tag(mapGoogleKeyVersion)); }),
  http.put(`${B}/settings/map-google-key`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, mapGoogleKeyVersion); if (p) return p;
    const b = await body<{ reason?: string; key?: string; clear?: boolean }>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) errs.push({ path: '/reason', code: 'invalid' });
    if (b.clear === true) { if (b.key) errs.push({ path: '/key', code: 'invalid' }); }
    else if (typeof b.key !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(b.key)) errs.push({ path: '/key', code: 'invalid' });
    if (errs.length) return fields(...errs);
    mapGoogleKey = b.clear === true ? false : true;
    mapGoogleKeyVersion += 1;
    save();
    return HttpResponse.json({ key_configured: mapGoogleKey, version: mapGoogleKeyVersion }, tag(mapGoogleKeyVersion));
  }),
  // 9886: the due-date overdue escalation policy
  http.get(`${B}/settings/due-date-escalation`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(DDE(), tag(DDE().version)); }),
  http.put(`${B}/settings/due-date-escalation`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, DDE().version); if (p) return p;
    const b = await body<Partial<DdeState> & { reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs: { path: string; code: string }[] = [];
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'invalid' });
    if (b.overdue_days !== undefined && !(Array.isArray(b.overdue_days) && b.overdue_days.length >= 1 && b.overdue_days.length <= 6 && b.overdue_days.every((d) => int(d, 1, 90)))) errs.push({ path: '/overdue_days', code: 'invalid' });
    if (b.escalate_after_days !== undefined && !int(b.escalate_after_days, 0, 90)) errs.push({ path: '/escalate_after_days', code: 'invalid' });
    if (b.quiet_start !== undefined && !int(b.quiet_start, 0, 23)) errs.push({ path: '/quiet_start', code: 'invalid' });
    if (b.quiet_end !== undefined && !int(b.quiet_end, 0, 23)) errs.push({ path: '/quiet_end', code: 'invalid' });
    if (b.channels && (b.channels.email || b.channels.push)) errs.push({ path: '/channels', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const rest: Partial<DdeState> = { ...b }; delete (rest as { reason?: string }).reason;
    Object.assign(DDE(), rest, { channels: { in_app: rest.channels?.in_app ?? DDE().channels.in_app, email: false, push: false }, version: DDE().version + 1 }); save();
    return HttpResponse.json(DDE(), tag(DDE().version));
  }),
  // 0.15.640 (migration 0760): the expiry radar
  http.get(`${B}/settings/expiry-radar`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().expiryRadar, tag(C().expiryRadar.version)); }),
  http.put(`${B}/settings/expiry-radar`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, C().expiryRadar.version); if (p) return p;
    const b = await body<{ enabled?: boolean; registers?: { register_key: string; field: string; lead_days: number[]; enabled?: boolean; recipients?: string; repeat_days?: number; overdue_days?: number }[]; contract_payments?: { enabled?: boolean; lead_days?: number[] }; delegation_ends?: { enabled?: boolean; lead_days?: number[]; roles?: boolean; delegations?: boolean; groups?: boolean }; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (!Array.isArray(b.registers)) errs.push({ path: '/registers', code: 'required' });
    const cands = C().expiryRadar.candidates;
    (b.registers ?? []).forEach((r, i) => {
      const c = cands.find((x) => x.register_key === r.register_key);
      if (!c) errs.push({ path: `/registers/${i}/register_key`, code: 'invalid' });
      else if (!c.fields.some((x) => x.code === r.field)) errs.push({ path: `/registers/${i}/field`, code: 'invalid' });
      const l = r.lead_days ?? [];
      if (!Array.isArray(l) || l.length < 1 || l.length > 6) errs.push({ path: `/registers/${i}/lead_days`, code: 'invalid' });
      else if (!l.every((d) => int(d, 1, 365))) errs.push({ path: `/registers/${i}/lead_days`, code: 'out_of_range' });
      else if (new Set(l).size !== l.length) errs.push({ path: `/registers/${i}/lead_days`, code: 'duplicate' });
      if (r.recipients !== undefined && !['matrix', 'responsible', 'both'].includes(r.recipients)) errs.push({ path: `/registers/${i}/recipients`, code: 'invalid' });
      if (r.overdue_days !== undefined && !int(r.overdue_days, 0, 365)) errs.push({ path: `/registers/${i}/overdue_days`, code: 'out_of_range' });
      if (r.repeat_days !== undefined && !int(r.repeat_days, 0, 365)) errs.push({ path: `/registers/${i}/repeat_days`, code: 'out_of_range' });
    });
    // 4731: the two reminder sources; absent keeps the stored values, as the real API does
    for (const name of ['contract_payments', 'delegation_ends'] as const) {
      const s = b[name];
      if (s === undefined) continue;
      if (typeof s.enabled !== 'boolean') errs.push({ path: `/${name}/enabled`, code: 'invalid' });
      const l = s.lead_days ?? [];
      if (!Array.isArray(l) || l.length < 1 || l.length > 6) errs.push({ path: `/${name}/lead_days`, code: 'invalid' });
      else if (!l.every((d) => int(d, 1, 365))) errs.push({ path: `/${name}/lead_days`, code: 'out_of_range' });
      else if (new Set(l).size !== l.length) errs.push({ path: `/${name}/lead_days`, code: 'duplicate' });
    }
    for (const t of ['roles', 'delegations', 'groups'] as const) {
      if (b.delegation_ends?.[t] !== undefined && typeof b.delegation_ends[t] !== 'boolean') errs.push({ path: `/delegation_ends/${t}`, code: 'invalid' });
    }
    const r = reasonErr(b.reason); if (r) return r;
    if (errs.length) return fields(...errs);
    const regs = b.registers!.map((r) => {
      const c = cands.find((x) => x.register_key === r.register_key)!;
      const fl = c.fields.find((x) => x.code === r.field)!;
      return { register_key: r.register_key, name_en: c.name_en, name_ar: c.name_ar, field: r.field, field_label_en: fl.label_en, field_label_ar: fl.label_ar, lead_days: [...r.lead_days].sort((x, y) => x - y), enabled: r.enabled ?? true, recipients: (r.recipients ?? 'matrix') as 'matrix' | 'responsible' | 'both', repeat_days: r.repeat_days ?? 0, overdue_days: r.overdue_days ?? 0 };
    });
    C().expiryRadar = { ...C().expiryRadar, enabled: b.enabled!, registers: regs,
      contract_payments: b.contract_payments ? { enabled: b.contract_payments.enabled!, lead_days: [...b.contract_payments.lead_days!].sort((x, y) => x - y) } : C().expiryRadar.contract_payments,
      delegation_ends: b.delegation_ends ? { enabled: b.delegation_ends.enabled!, lead_days: [...b.delegation_ends.lead_days!].sort((x, y) => x - y), roles: b.delegation_ends.roles ?? C().expiryRadar.delegation_ends.roles, delegations: b.delegation_ends.delegations ?? C().expiryRadar.delegation_ends.delegations, groups: b.delegation_ends.groups ?? C().expiryRadar.delegation_ends.groups } : C().expiryRadar.delegation_ends,
      version: C().expiryRadar.version + 1, updated_at: new Date().toISOString(), updated_by: { id: 'u-admin', display_name: 'Admin User' } }; save();
    return HttpResponse.json(C().expiryRadar, tag(C().expiryRadar.version));
  }),
  http.get(`${B}/settings/idle-task-alert`, () => { const g = guard(); if (g) return g; return HttpResponse.json(C().idle, tag(C().idle.version)); }),
  http.put(`${B}/settings/idle-task-alert`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, C().idle.version); if (p) return p;
    const b = await body<{ enabled?: boolean; working_days?: number; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!int(b.working_days, 1, 30)) errs.push({ path: '/working_days', code: 'out_of_range' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    C().idle = { enabled: b.enabled!, working_days: b.working_days!, version: C().idle.version + 1, updated_by: me() }; db().admin.idleDays = b.working_days!; save();
    return HttpResponse.json(C().idle, tag(C().idle.version));
  }),

  // ------------------------------------------------------------------ team / scope match of Procurement (0.9.1, Q97)
  // 0.12.9 (P4b): codes of the catalogue, groups, read-only for Procurement and Contractors (can_edit), step-up when eligibility changes
  http.get(`${B}/settings/team-scope-match`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...SM(), can_edit: isAdmin() }, tag(SM().version)); }),
  http.put(`${B}/settings/team-scope-match`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, SM().version); if (p) return p;
    const b = await body<TeamScopeMatchInput & { reason?: string } & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs = validateScopeMatch(b);
    if (errs.length) return fields(...errs);
    const { codes, catalogue, scopes } = errs.result;
    if (matchRules({ catalogue, scopes }) !== matchRules({ catalogue: SM().catalogue as Cat[], scopes: SM().scopes.map((s) => ({ ...s, allowed_groups: [...(s.allowed_groups ?? [])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) })) }) && !stepUpValid()) return stepUp();
    C().scopeMatch = { specializations: codes, groups: ['CW', 'TE'], catalogue, scopes, version: SM().version + 1, can_edit: true, updated_at: new Date().toISOString(), updated_by: me() } as TeamScopeMatch;
    save();
    return HttpResponse.json(C().scopeMatch, tag(C().scopeMatch.version));
  }),

  // ------------------------------------------------------------------ contractor rules and the two reports (0.12.9, P4b: Q142, Q145, Q147, D145b)
  // LS-5 (0.15.1092): the Company Type to party type conversion, a Settings-managed list
  http.get(`${B}/settings/party-type-map`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PTM(), tag(PTM().version)); }),
  http.put(`${B}/settings/party-type-map`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, PTM().version); if (p) return p;
    const b = await body<{ reason?: string; map?: { source: string; party_type: string }[] }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!Array.isArray(b.map)) return fields({ path: '/map', code: 'invalid' });
    const seen = new Set<string>();
    for (const [i, m] of b.map.entries()) {
      const src = String(m?.source ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (!src) return fields({ path: `/map/${i + 1}/source`, code: 'invalid' });
      if (seen.has(src)) return fields({ path: `/map/${i + 1}`, code: 'duplicate' });
      seen.add(src);
      if (!PTM().party_types.includes(String(m?.party_type))) return fields({ path: `/map/${i + 1}/party_type`, code: 'unknown_type' });
    }
    for (const m of b.map) {
      const src = String(m.source).toLowerCase().replace(/[^a-z0-9]+/g, '');
      const row = PTM().map.find((x) => x.source === src);
      if (row) row.party_type = String(m.party_type); else PTM().map.push({ source: src, party_type: String(m.party_type) });
    }
    PTM().version += 1;
    save();
    return HttpResponse.json(PTM(), tag(PTM().version));
  }),
  http.get(`${B}/settings/contractor-rules`, () => { const g = guard(); if (g) return g; return HttpResponse.json(CR(), tag(CR().version)); }),
  http.put(`${B}/settings/contractor-rules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, CR().version); if (p) return p;
    const b = await body<ContractorRulesInput & { reason?: string } & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs = validateContractorRules(b);
    if (errs.length) return fields(...errs);
    const same = (x: string[], y: string[]) => [...x].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join('|') === [...y].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join('|');
    if ((!same(b.cw_delivery_scopes, CR().cw_delivery_scopes) || !same(b.internal_team_types, CR().internal_team_types)) && !stepUpValid()) return stepUp();
    const { reason: _r, ...rest } = b;
    void _r;
    C().contractorRules = { ...(rest as ContractorRulesInput), version: CR().version + 1, updated_at: new Date().toISOString(), updated_by: me() };
    save();
    return HttpResponse.json(C().contractorRules, tag(C().contractorRules.version));
  }),
  http.get(`${B}/reports/team-scope-mismatch`, () => { const g = guard(); if (g) return g; return HttpResponse.json(MISMATCH); }),
  http.get(`${B}/settings/sla-tasks`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: SLA_TASKS, counts: slaCounts() }); }),
  http.put(`${B}/settings/sla-tasks/:task/no-sla`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { no_sla?: boolean; reason?: string };
    const row = SLA_TASKS.find((x) => x.task_code === params.task);
    if (!row) return problem(404, 'not_found', 'Not found');
    if (row.mode === 'set') return problem(422, 'validation_failed', 'Validation failed');
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed');
    row.mode = b.no_sla ? 'none' : 'undecided'; row.none_reason = b.no_sla ? b.reason.trim() : null;
    return HttpResponse.json({ task_code: row.task_code, is_none: !!b.no_sla });
  }),
  http.get(`${B}/reports/gecol-hlc-counts`, () => { const g = guard(); if (g) return g; return HttpResponse.json(GECOL_HLC_COUNTS); }),
  http.get(`${B}/reports/contractor-performance`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ as_of: '2026-11-26T12:00:00.000Z', thresholds: perf.thresholds, items: PERF_ROWS }); }),
  http.get(`${B}/settings/contractor-performance`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ thresholds: perf.thresholds, version: perf.version, can_edit: true, updated_at: null, updated_by: null }, tag(perf.version)); }),
  http.put(`${B}/settings/contractor-performance`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, perf.version); if (p) return p;
    const b = await body<{ reason?: string; thresholds: typeof PERF_DEFAULT }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    perf = { thresholds: b.thresholds, version: perf.version + 1 };
    return HttpResponse.json({ thresholds: perf.thresholds, version: perf.version, can_edit: true, updated_at: new Date().toISOString(), updated_by: null }, tag(perf.version));
  }),
  // ------------------------------------------------------------------ company score (K5, migration 0878)
  http.get(`${B}/reports/company-score`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ as_of: '2026-11-28T12:00:00.000Z', weights: scoreCfg.weights, adjust_bound: scoreCfg.adjust_bound, grace_days: scoreCfg.grace_days, items: [scoreOf()] }); }),
  http.get(`${B}/companies/:id/score`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...scoreOf(), adjust_bound: scoreCfg.adjust_bound }); }),
  http.get(`${B}/settings/company-score`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...scoreCfg, can_edit: true }, tag(scoreCfg.version)); }),
  http.put(`${B}/settings/company-score`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, scoreCfg.version); if (p) return p;
    const b = await body<{ reason?: string; weights: Record<string, number>; adjust_bound: number; delay_ceiling: number; grace_days: number; cost_ceiling_pct: number }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (Object.values(b.weights).reduce((a, x) => a + x, 0) !== 100) return fields({ path: '/weights', code: 'sum_not_100' });
    scoreCfg = { weights: b.weights, adjust_bound: b.adjust_bound, delay_ceiling: b.delay_ceiling, grace_days: b.grace_days, cost_ceiling_pct: b.cost_ceiling_pct, version: scoreCfg.version + 1 };
    return HttpResponse.json({ ...scoreCfg, can_edit: true }, tag(scoreCfg.version));
  }),
  http.get(`${B}/settings/company-score/custom-factors`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...customF, measures: MEASURES, can_edit: true }, tag(customF.version)); }),
  http.put(`${B}/settings/company-score/custom-factors`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, customF.version); if (p) return p;
    const b = await body<{ reason?: string; factors: CF[] }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.factors.filter((f) => f.enabled).reduce((a, f) => a + f.weight, 0) > 50) return fields({ path: '/factors', code: 'weights_over_50' });
    customF = { factors: b.factors, version: customF.version + 1 };
    return HttpResponse.json({ ...customF, measures: MEASURES, can_edit: true }, tag(customF.version));
  }),
  http.get(`${B}/companies/:id/score/history`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [...frozen].sort((a, b) => (a.period < b.period ? 1 : -1)).map((f) => ({ party_id: '00000000-0000-4000-8000-0000000000c1', name: 'Delta Build', ...f, change: null, direction: 'none', previous_period: null })) }); }),
  http.get(`${B}/reports/company-score/history`, ({ request }) => {
    const g = guard(); if (g) return g;
    const period = new URL(request.url).searchParams.get('period') ?? '';
    return HttpResponse.json({ period, items: frozen.filter((f) => f.period === period).map((f) => ({ party_id: '00000000-0000-4000-8000-0000000000c1', name: 'Delta Build', ...f })) });
  }),
  http.post(`${B}/reports/company-score/freeze`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ period: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!frozen.some((f) => f.period === b.period)) { frozen = [...frozen, { period: b.period, total: scoreOf().total, rank: 1, rank_of: 1 }]; return HttpResponse.json({ period: b.period, written: 1, skipped: 0 }); }
    return HttpResponse.json({ period: b.period, written: 0, skipped: 1 });
  }),
  http.post(`${B}/companies/:id/score/adjustment`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ points: number; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (Math.abs(b.points) > scoreCfg.adjust_bound) return fields({ path: '/points', code: 'out_of_range' });
    scoreAdj = b.points === 0 ? null : { points: b.points, reason: (b.reason ?? '').trim() };
    return HttpResponse.json({ ok: true });
  }),

  http.get(`${B}/settings/finance-budgets`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ budgets: fbud.budgets, version: fbud.version, can_edit: true, updated_at: null, updated_by: null }, tag(fbud.version)); }),
  http.put(`${B}/settings/finance-budgets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, fbud.version); if (p) return p;
    const b = await body<{ reason?: string; budgets: typeof fbud.budgets }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const seen = new Set<string>();
    for (const [i, l] of b.budgets.lines.entries()) {
      if (seen.has(`${l.scope}:${l.ref}`)) return problem(422, 'validation_failed', 'One line per site or contractor.', { errors: [{ path: `/budgets/lines/${i + 1}/ref`, code: 'duplicate' }] });
      seen.add(`${l.scope}:${l.ref}`);
    }
    fbud = { budgets: b.budgets, version: fbud.version + 1 };
    return HttpResponse.json({ budgets: fbud.budgets, version: fbud.version, can_edit: true, updated_at: new Date().toISOString(), updated_by: null }, tag(fbud.version));
  }),
  // ------------------------------------------------------------------ PMO finance (0.15.9613, migration 9613)
  http.get(`${B}/settings/pmo-finance`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmfSettingsView(), tag(pmfSettings.version)); }),
  http.put(`${B}/settings/pmo-finance`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, pmfSettings.version); if (p) return p;
    const b = await body<{ reason?: string; base_currency?: string; match_tolerance_pct?: number; require_invoice_match?: boolean }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!/^[A-Z]{3}$/.test(b.base_currency ?? '') || typeof b.match_tolerance_pct !== 'number' || b.match_tolerance_pct < 0 || b.match_tolerance_pct > 100 || typeof b.require_invoice_match !== 'boolean') return fields({ path: '/base_currency', code: 'invalid' });
    pmfSettings = { base_currency: b.base_currency!, match_tolerance_pct: b.match_tolerance_pct, require_invoice_match: b.require_invoice_match, version: pmfSettings.version + 1 };
    return HttpResponse.json(pmfSettingsView(), tag(pmfSettings.version));
  }),
  http.get(`${B}/pmo-finance/funding`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ base_currency: pmfSettings.base_currency, can_edit: isAdmin(), sources: pmfSources }); }),
  http.post(`${B}/pmo-finance/funding`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; name?: string; funder_party_id?: string; site_id?: string; contract_ref?: string; currency?: string; committed_amount?: number; notes?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!b.name?.trim() || !/^[A-Z]{3}$/.test(b.currency ?? '') || typeof b.committed_amount !== 'number' || b.committed_amount < 0) return fields({ path: '/name', code: 'invalid' });
    const now = new Date().toISOString();
    const src: PmfSource = { id: crypto.randomUUID(), name: b.name.trim(), funder_party_id: b.funder_party_id ?? null, funder_name: null, site_id: b.site_id ?? null, site_code: null, site_name: null, contract_ref: b.contract_ref ?? null, currency: b.currency!, committed_amount: b.committed_amount, committed_base: b.currency === pmfSettings.base_currency ? b.committed_amount : null, disbursed: 0, disbursed_base: b.currency === pmfSettings.base_currency ? 0 : null, remaining: b.committed_amount, remaining_base: b.currency === pmfSettings.base_currency ? b.committed_amount : null, rates_missing: b.currency !== pmfSettings.base_currency, disbursements: 0, status: 'active', notes: b.notes ?? null, created_at: now, updated_at: now };
    pmfSources = [src, ...pmfSources];
    return HttpResponse.json(src);
  }),
  http.put(`${B}/pmo-finance/funding/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; status?: string; notes?: string | null }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const src = pmfSources.find((x) => x.id === params.id);
    if (!src) return problem(404, 'not_found', 'This funding source does not exist.');
    if (b.status !== 'active' && b.status !== 'closed') return fields({ path: '/status', code: 'invalid' });
    src.status = b.status; if (b.notes !== undefined) src.notes = b.notes; src.updated_at = new Date().toISOString();
    return HttpResponse.json(src);
  }),
  http.post(`${B}/pmo-finance/funding/:id/disbursements`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; amount?: number; currency?: string; received_date?: string; note?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const src = pmfSources.find((x) => x.id === params.id);
    if (!src) return problem(404, 'not_found', 'This funding source does not exist.');
    if (src.status !== 'active') return fields({ path: '/source_id', code: 'closed' });
    if (typeof b.amount !== 'number' || b.amount <= 0 || !/^[A-Z]{3}$/.test(b.currency ?? '')) return fields({ path: '/amount', code: 'invalid' });
    src.disbursements += 1;
    if (b.currency === src.currency) {
      src.disbursed = (src.disbursed ?? 0) + b.amount;
      src.remaining = src.committed_amount - src.disbursed;
      if (src.currency === pmfSettings.base_currency) { src.disbursed_base = src.disbursed; src.remaining_base = src.remaining; }
    } else { src.rates_missing = true; }
    src.updated_at = new Date().toISOString();
    return HttpResponse.json(src);
  }),
  http.get(`${B}/pmo-finance/fx-rates`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ rates: pmfRates, can_edit: isAdmin() }); }),
  http.post(`${B}/pmo-finance/fx-rates`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; from_currency?: string; to_currency?: string; rate?: number; effective_date?: string; source?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!/^[A-Z]{3}$/.test(b.from_currency ?? '') || !/^[A-Z]{3}$/.test(b.to_currency ?? '') || b.from_currency === b.to_currency || typeof b.rate !== 'number' || b.rate <= 0) return fields({ path: '/rate', code: 'invalid' });
    const now = new Date().toISOString();
    const row = { id: crypto.randomUUID(), from_currency: b.from_currency!, to_currency: b.to_currency!, rate: b.rate, effective_date: b.effective_date ?? '', source: b.source ?? null, created_at: now };
    const i = pmfRates.findIndex((x) => x.from_currency === row.from_currency && x.to_currency === row.to_currency && x.effective_date === row.effective_date);
    if (i >= 0) pmfRates[i] = { ...row, id: pmfRates[i]!.id }; else pmfRates = [row, ...pmfRates];
    return HttpResponse.json(pmfRates.find((x) => x.from_currency === row.from_currency && x.to_currency === row.to_currency && x.effective_date === row.effective_date)!);
  }),
  http.get(`${B}/pmo-finance/cost-classes`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ classes: pmfClasses, can_edit: isAdmin() }); }),
  http.post(`${B}/pmo-finance/cost-classes`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; scope?: string; ref?: string; cost_class?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if ((b.scope !== 'site' && b.scope !== 'party') || !b.ref || (b.cost_class !== 'capex' && b.cost_class !== 'opex')) return fields({ path: '/cost_class', code: 'invalid' });
    const row = { scope: b.scope as 'site' | 'party', ref: b.ref, cost_class: b.cost_class as 'capex' | 'opex', updated_at: new Date().toISOString(), updated_by: null };
    const i = pmfClasses.findIndex((x) => x.scope === row.scope && x.ref === row.ref);
    if (i >= 0) pmfClasses[i] = row; else pmfClasses = [...pmfClasses, row];
    return HttpResponse.json(row);
  }),
  http.get(`${B}/pmo-finance/ledger`, ({ request }) => {
    const g = guard(); if (g) return g;
    const status = new URL(request.url).searchParams.get('status');
    const entries = status ? pmfEntries.filter((e) => e.status === status) : pmfEntries;
    return HttpResponse.json({ available: true, base_currency: pmfSettings.base_currency, match_tolerance_pct: pmfSettings.match_tolerance_pct, require_invoice_match: pmfSettings.require_invoice_match, can_edit: isAdmin(), count: entries.length, entries });
  }),
  http.post(`${B}/pmo-finance/ledger/entries`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; source?: string; entry_ref?: string; entry_date?: string; amount?: number; currency?: string; description?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if ((b.source !== 'invoice' && b.source !== 'advance' && b.source !== 'manual') || !b.entry_ref?.trim() || typeof b.amount !== 'number' || b.amount === 0 || !/^[A-Z]{3}$/.test(b.currency ?? '')) return fields({ path: '/amount', code: 'invalid' });
    if (pmfEntries.some((e) => e.source === b.source && e.entry_ref === b.entry_ref)) return fields({ path: '/entry_ref', code: 'duplicate' });
    const e: PmfEntry = { id: crypto.randomUUID(), source: b.source, entry_ref: b.entry_ref.trim(), entry_date: b.entry_date ?? '', amount: b.amount, currency: b.currency!, description: b.description ?? null, matched_total: 0, matched_count: 0, status: 'unmatched', matches: [], created_at: new Date().toISOString() };
    pmfEntries = [e, ...pmfEntries];
    return HttpResponse.json(e);
  }),
  http.post(`${B}/pmo-finance/ledger/entries/:entryId/matches`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; invoice_entity_id?: string; amount?: number; note?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const e = pmfEntries.find((x) => x.id === params.entryId);
    if (!e) return problem(404, 'not_found', 'This ledger entry does not exist.');
    if (typeof b.amount !== 'number' || b.amount === 0 || (b.amount > 0) !== (e.amount > 0)) return fields({ path: '/amount', code: 'invalid' });
    if (Math.abs(e.matched_total + b.amount) > Math.abs(e.amount)) return fields({ path: '/amount', code: 'exceeds_entry' });
    if (e.matches.some((m) => m.invoice_entity_id === b.invoice_entity_id)) return fields({ path: '/invoice_entity_id', code: 'duplicate' });
    e.matches = [...e.matches, { id: crypto.randomUUID(), invoice_entity_id: b.invoice_entity_id ?? '', matched_amount: b.amount, currency: e.currency, note: b.note ?? null, created_at: new Date().toISOString() }];
    e.matched_total += b.amount; e.matched_count = e.matches.length; e.status = pmfEntryStatus(e);
    return HttpResponse.json(e);
  }),
  http.post(`${B}/pmo-finance/ledger/matches/:matchId/unmatch`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const e = pmfEntries.find((x) => x.matches.some((m) => m.id === params.matchId));
    if (!e) return problem(404, 'not_found', 'This match does not exist.');
    const m = e.matches.find((x) => x.id === params.matchId)!;
    e.matches = e.matches.filter((x) => x.id !== params.matchId);
    e.matched_total -= m.matched_amount; e.matched_count = e.matches.length; e.status = pmfEntryStatus(e);
    return HttpResponse.json({ id: m.id, entry_id: e.id, removed: true });
  }),
  http.get(`${B}/pmo-finance/ledger/reconciliation`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmfRecon()); }),
  http.get(`${B}/settings/start-checklist`, () => {
    const g = needAdmin(); if (g) return g;
    const items = [['calendar', true, 1, 'sla/calendar'], ['holidays', true, 9, 'sla/calendar'], ['sla_rules', false, 0, 'sla/rules'], ['weights', false, 0, 'sla/weights'], ['mail_kinds', false, 0, 'alerts/mail'], ['alert_rules', false, 0, 'alerts/rules'], ['register_links', false, 0, 'registers/columns'], ['budgets', false, 0, 'screens/finance-hub'], ['staff', false, 1, 'security/staff']] as const;
    return HttpResponse.json({ items: items.map(([key, done, count, l]) => ({ key, done, count, link: `/admin/settings/${l}` })), done: 2, total: items.length });
  }),
  http.get(`${B}/reports/contractors-completeness`, () => { const g = guard(); if (g) return g; return HttpResponse.json(COMPLETENESS); }),

  // ------------------------------------------------------------------ link triggers (0.15.488, migration 0629): proposals only
  http.get(`${B}/settings/link-triggers`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({
      links: [{ register_key: 'invoices', field_code: 'procurement_record_id', target_register: 'procurement', source_fields: [{ code: 'due_date', field_type: 'date' }, { code: 'stage', field_type: 'list' }], target_fields: [{ code: 'delivery_date', field_type: 'date' }, { code: 'stage', field_type: 'list' }] }],
      triggers: LINK_TRIGGERS.map((x) => ({ ...x, target_register: 'procurement', open_proposals: LINK_PROPOSALS.filter((p) => p.status === 'open').length })),
    });
  }),
  http.post(`${B}/settings/link-triggers`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (LINK_TRIGGERS.some((x) => x.register_key === b.register_key && x.field_code === b.field_code && x.target_field === b.target_field)) return fields({ path: '/target_field', code: 'duplicate' });
    const id = `00000000-0000-4000-8000-00000000c${String(LINK_TRIGGERS.length + 1).padStart(3, '0')}`;
    LINK_TRIGGERS.push({ id, register_key: String(b.register_key), field_code: String(b.field_code), source_field: String(b.source_field), target_field: String(b.target_field), enabled: b.enabled === true, rev: 1 });
    return HttpResponse.json({ id });
  }),
  http.put(`${B}/settings/link-triggers/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const x = LINK_TRIGGERS.find((t) => t.id === String(params.id));
    if (!x) return problem(404, 'not_found', 'Not found');
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.target_field !== x.target_field) return fields({ path: '/target_field', code: 'immutable' });
    x.source_field = String(b.source_field); x.enabled = b.enabled === undefined ? x.enabled : b.enabled === true; x.rev += 1;
    return HttpResponse.json({ id: x.id });
  }),
  http.post(`${B}/settings/link-triggers/:id/preview`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    if (!LINK_TRIGGERS.some((t) => t.id === String(params.id))) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({ dry_run: true, total: 1, items: [{ source_code: 'INV-001', target_register: 'procurement', target_code: 'PO-001', before: '2031-01-01', after: '2031-02-01' }] });
  }),
  http.get(`${B}/me/link-proposals`, ({ request }) => {
    const g = guard(); if (g) return g;
    const st = new URL(request.url).searchParams.get('status') ?? 'open';
    return HttpResponse.json({ items: LINK_PROPOSALS.filter((p) => st === 'all' || p.status === st) });
  }),
  http.post(`${B}/link-proposals/:id/apply`, ({ params }) => {
    const g = guard(); if (g) return g;
    const p = LINK_PROPOSALS.find((x) => x.id === String(params.id));
    if (!p) return problem(404, 'not_found', 'Not found');
    if (p.status !== 'open') return problem(409, 'invalid_transition', 'The proposal is closed already.');
    p.status = 'applied';
    return HttpResponse.json({ id: p.id, status: 'applied', new_record: '00000000-0000-4000-8000-00000000d001' });
  }),
  http.post(`${B}/link-proposals/:id/dismiss`, ({ params }) => {
    const g = guard(); if (g) return g;
    const p = LINK_PROPOSALS.find((x) => x.id === String(params.id));
    if (!p) return problem(404, 'not_found', 'Not found');
    if (p.status !== 'open') return problem(409, 'invalid_transition', 'The proposal is closed already.');
    p.status = 'dismissed';
    return HttpResponse.json({ id: p.id, status: 'dismissed' });
  }),
  // ------------------------------------------------------------------ alert rules (0.15.242, migration 0342): notifications only
  http.get(`${B}/settings/alert-rules/link-orphans`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ links: [
      { register_key: 'invoices', field_code: 'procurement_record_id', target_register: 'procurement', rows_with_value: 12, orphan_rows: 2, examples: ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'] },
      { register_key: 'financial_advances', field_code: 'advance_id', target_register: 'financial_advances', rows_with_value: 5, orphan_rows: 0, examples: [] },
    ] });
  }),
  http.get(`${B}/settings/alert-rules/:id/dry-run`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ rule_id: String(params.id), would_fire: 2, notifications: 5, targets: [{ period_key: 'week:2026-11-22', target: 'issues.risk_entity_id' }, { period_key: 'week:2026-11-22', target: 'invoices.advance_id' }] });
  }),
  http.get(`${B}/settings/alert-rules/:id/log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ runs: [{ run_at: '2026-11-28T03:00:00Z', fired: 2 }], fires: [{ fired_at: '2026-11-28T03:00:00Z', period_key: 'week:2026-11-22', target: 'issues.risk_entity_id' }] });
  }),
  http.get(`${B}/settings/alert-rules/runs`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ runs: [
      { id: 2, rule_id: ALERT_RULES[0]?.id ?? '00000000-0000-4000-8000-000000000001', rule_code: ALERT_RULES[0]?.code ?? 'rule', kind: ALERT_RULES[0]?.kind ?? 'weekly_status_missing', run_at: '2026-11-28T03:00:00Z', fired: 3 },
      { id: 1, rule_id: ALERT_RULES[0]?.id ?? '00000000-0000-4000-8000-000000000001', rule_code: ALERT_RULES[0]?.code ?? 'rule', kind: ALERT_RULES[0]?.kind ?? 'weekly_status_missing', run_at: '2026-11-27T03:00:00Z', fired: 0 },
    ] });
  }),
  http.get(`${B}/settings/alert-rules`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({
      rules: ALERT_RULES,
      source_states: [
        { kind: 'report_threshold', state: 'ready' },
        { kind: 'pmo_evm_variance', state: 'awaiting_source' },
        { kind: 'pmo_risk_threshold', state: 'awaiting_source' },
        { kind: 'pmo_gate_due', state: 'awaiting_source' },
        { kind: 'pmo_benefits_review_due', state: 'awaiting_source' },
        { kind: 'pmo_budget_overrun', state: 'awaiting_source' },
        { kind: 'pmo_capacity_crisis', state: 'awaiting_source' },
      ],
      catalogue: {
        kinds: [{ kind: 'weekly_status_missing', params: [] }, { kind: 'record_idle', params: ['register_key', 'state', 'days'] }, { kind: 'kpi_threshold', params: ['kpi', 'op', 'value'] }, { kind: 'advance_unsettled', params: ['days'] }, { kind: 'invoice_due_soon', params: ['days'] }, { kind: 'link_orphans', params: ['register_key', 'field_code', 'min_rows'] }, { kind: 'sla_breach', params: ['party_type', 'min_late_days', 'min_snags'] }, { kind: 'link_empty', params: ['register_key', 'field_code', 'min_rows'] }, { kind: 'dlp_ending', params: ['days_before'] }, { kind: 'result_failed', params: ['register_key', 'field_code', 'fail_values', 'snag_field', 'auto_snag'] }, { kind: 'date_approaching', params: ['register_key', 'date_field', 'days_before', 'overdue_days'] }, { kind: 'stock_below_reorder', params: ['draft_pr'] }, { kind: 'region_progress_drop', params: ['points', 'days'] }, { kind: 'stuck_site', params: ['days'] }, { kind: 'task_overdue', params: ['days_late', 'repeat_days', 'holders'] }, { kind: 'contractor_rejection_spike', params: ['days', 'min_rejections', 'factor'] }, { kind: 'link_conflict', params: ['register_key', 'field_code', 'min_rows'] }, { kind: 'company_doc_expiry', params: ['type_code', 'days', 'repeat_weekly'] }],
        kpis: [{ code: 'sla_breach', label_en: 'SLA breaches (open tasks past the maximum)', label_ar: 'تجاوزات SLA', unit: 'pct', direction: 'lower' }, { code: 'stale_tasks', label_en: 'Stale tasks (idle for N working days)', label_ar: 'مهام راكدة', unit: 'pct', direction: 'lower' }],
        audiences: ['system_admin', 'module'],
        templates: [
          { id: 'weekly-status', kind: 'weekly_status_missing', params: {}, audience: { type: 'system_admin' }, link: '/status-updates', title_en: 'Weekly status missing: {{region}}', title_ar: 'التحديث الأسبوعي غير مسلّم: {{region}}', body_en: 'No weekly status update for {{region}} for the week of {{week}}.', body_ar: 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.' },
          { id: 'issue-stuck', kind: 'record_idle', params: { register_key: 'issues', state: 'entry', days: 7 }, audience: { type: 'system_admin' }, link: null, title_en: 'Issue idle for {{days}} days: {{record}}', title_ar: 'مشكلة بلا حركة منذ {{days}} أيام: {{record}}', body_en: '{{record}} has been {{state}} for at least {{days}} days.', body_ar: '{{record}} في حالة {{state}} منذ {{days}} أيام على الأقل.' },
        ],
        registers: [{ register_key: 'issues', name_en: 'Issue Log', name_ar: 'سجل البلاغات', module_key: 'sites' }, { register_key: 'change_control', name_en: 'Change Control Log', name_ar: 'سجل التحكم بالتغيير', module_key: 'sites' }],
        date_fields: [{ register_key: 'issues', code: 'target_date', label_en: 'Target Date', label_ar: 'التاريخ المستهدف' }, { register_key: 'change_control', code: 'review_date', label_en: 'Review Date', label_ar: 'تاريخ المراجعة' }],
        modules: [{ key: 'sites', name_en: 'Sites' }, { key: 'procurement', name_en: 'Procurement' }],
      },
    });
  }),
  http.post(`${B}/settings/alert-rules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    if (typeof b.kind !== 'string' || !['weekly_status_missing', 'record_idle', 'task_overdue', 'kpi_threshold', 'advance_unsettled', 'invoice_due_soon', 'link_orphans', 'sla_breach', 'link_empty', 'dlp_ending', 'result_failed', 'date_approaching', 'stock_below_reorder', 'region_progress_drop', 'stuck_site', 'contractor_rejection_spike', 'link_conflict', 'company_doc_expiry'].includes(b.kind)) return fields({ path: '/kind', code: 'invalid' });
    if (ALERT_RULES.some((x) => x.code === b.code)) return fields({ path: '/code', code: 'conflict' });
    const row = {
      id: `00000000-0000-4000-8000-${String(ALERT_RULES.length + 1).padStart(12, '0')}`,
      code: String(b.code), kind: b.kind as 'weekly_status_missing' | 'record_idle' | 'task_overdue' | 'kpi_threshold' | 'advance_unsettled' | 'invoice_due_soon' | 'link_orphans' | 'sla_breach' | 'link_empty' | 'dlp_ending' | 'result_failed' | 'date_approaching' | 'stock_below_reorder' | 'region_progress_drop' | 'stuck_site' | 'contractor_rejection_spike' | 'link_conflict' | 'company_doc_expiry',
      params: (b.params ?? {}) as Record<string, unknown>, audience: (b.audience ?? { type: 'system_admin' }) as Record<string, unknown>,
      title_en: String(b.title_en ?? ''), title_ar: String(b.title_ar ?? ''), body_en: String(b.body_en ?? ''), body_ar: String(b.body_ar ?? ''),
      link: (b.link ?? null) as string | null, enabled: b.enabled !== false, locked: b.locked === true, version: 1,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    ALERT_RULES.push(row);
    return HttpResponse.json({ id: row.id, version: 1 }, { status: 201 });
  }),
  http.put(`${B}/settings/alert-rules/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const row = ALERT_RULES.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'The alert rule.');
    const p = ver(request, row.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    if (row.locked && b.locked !== false) return fields({ path: '/locked', code: 'rule_locked' });
    Object.assign(row, {
      kind: b.kind ?? row.kind, params: b.params ?? row.params, audience: b.audience ?? row.audience,
      title_en: b.title_en ?? row.title_en, title_ar: b.title_ar ?? row.title_ar, body_en: b.body_en ?? row.body_en, body_ar: b.body_ar ?? row.body_ar,
      link: b.link === undefined ? row.link : b.link, enabled: b.enabled ?? row.enabled, locked: b.locked ?? row.locked, version: row.version + 1, updated_at: new Date().toISOString(),
    });
    return HttpResponse.json({ id: row.id, version: row.version });
  }),
  // ------------------------------------------------------------------ automation rules (I-1 stage 1, contract 0.15.4297, migration 4297): trigger + conditions + actions
  http.get(`${B}/settings/automation-flows/:id/preview`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const row = AUTOMATION_FLOWS.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The automation rule.');
    return HttpResponse.json({ rule_id: row.id, dry_run: true, total: 1, targets: [{ period_key: 'state:approved:0', target: '00000000-0000-4000-8000-000000000005', label: 'ISS-1' }], actions: row.actions.map((a) => String(a.type)) });
  }),
  http.get(`${B}/settings/automation-flows/:id/log`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const row = AUTOMATION_FLOWS.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The automation rule.');
    return HttpResponse.json({ rule_id: row.id, fires: [{ rule_id: row.id, period_key: 'state:approved:0', target: '00000000-0000-4000-8000-000000000005', fired_at: '2026-12-07T03:00:00Z' }] });
  }),
  http.get(`${B}/settings/automation-flows`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({
      rules: AUTOMATION_FLOWS,
      alert_rules: ALERT_RULES.filter((r) => ['weekly_status_missing', 'record_idle'].includes(r.kind)),
      link_triggers: { links: [], triggers: [{ id: '00000000-0000-4000-8000-000000000006', register_key: 'issues', field_code: 'risk_entity_id', source_field: 'risk_entity_id', target_field: 'risk_entity_id', enabled: true, open_proposals: 0 }] },
      catalogue: AUTOMATION_CATALOGUE,
      orchestration: ORCHESTRATION,
      governance: GOVERNANCE,
    });
  }),
  http.post(`${B}/settings/automation-flows`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const t = (b.trigger ?? {}) as Record<string, unknown>;
    if (typeof t.kind !== 'string' || !['state_changed', 'date_reached', 'record_idle', 'weekly_status_missing', 'pmo_event', 'engine_event', 'record_event', 'scheduled'].includes(t.kind)) return fields({ path: '/trigger', code: 'invalid' });
    if (AUTOMATION_FLOWS.some((x) => x.code === b.code)) return fields({ path: '/code', code: 'conflict' });
    const row: AutomationFlowRow = {
      id: `00000000-0000-4000-8000-${String(AUTOMATION_FLOWS.length + 2).padStart(12, '0')}`,
      code: String(b.code), name_en: String(b.name_en ?? ''), name_ar: String(b.name_ar ?? ''),
      trigger: t, conditions: (b.conditions ?? null) as Record<string, unknown> | null,
      actions: (b.actions ?? []) as Record<string, unknown>[], enabled: b.enabled === true, version: 1,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    AUTOMATION_FLOWS.push(row);
    return HttpResponse.json({ id: row.id, version: 1 }, { status: 201 });
  }),
  http.put(`${B}/settings/automation-flows/orchestration-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const cfg = { ...b }; delete cfg.reason;
    ORCHESTRATION = { ...ORCHESTRATION, ...(cfg as typeof ORCHESTRATION), version: ORCHESTRATION.version + 1 };
    return HttpResponse.json(ORCHESTRATION);
  }),
  http.put(`${B}/settings/automation-flows/governance-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const cfg = { ...b }; delete cfg.reason;
    GOVERNANCE = { ...GOVERNANCE, ...(cfg as typeof GOVERNANCE), version: GOVERNANCE.version + 1 };
    return HttpResponse.json(GOVERNANCE);
  }),
  http.get(`${B}/settings/automation-flows/governance-preview`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ dry_run: true, enabled: GOVERNANCE.enabled, approval: 0, duplicate: 0, data_quality: 0, quarantine: 0, permission: 0, doors: GOVERNANCE.doors });
  }),
  http.put(`${B}/settings/automation-flows/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const row = AUTOMATION_FLOWS.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'The automation rule.');
    const p = ver(request, row.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    Object.assign(row, {
      name_en: b.name_en ?? row.name_en, name_ar: b.name_ar ?? row.name_ar,
      trigger: b.trigger ?? row.trigger, conditions: b.conditions === undefined ? row.conditions : b.conditions,
      actions: b.actions ?? row.actions, enabled: b.enabled ?? row.enabled, version: row.version + 1, updated_at: new Date().toISOString(),
    });
    return HttpResponse.json({ id: row.id, version: row.version });
  }),

  // ------------------------------------------------------------------ notification policy
  // sealed dormant SMTP/VAPID store (migration 12225): OFF by default, secret write-only, never activates
  http.get(`${B}/admin/mail/transport`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ channel: 'smtp', enabled: false, config: {}, has_secret: false, version: 1, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.put(`${B}/admin/mail/transport`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await request.json() as Record<string, unknown>; return HttpResponse.json({ channel: 'smtp', enabled: b.enabled === true, config: b.config ?? {}, has_secret: typeof b.secret === 'string', version: 2, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.get(`${B}/admin/web-push/transport`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ channel: 'vapid', enabled: false, config: {}, has_secret: false, version: 1, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.put(`${B}/admin/web-push/transport`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await request.json() as Record<string, unknown>; return HttpResponse.json({ channel: 'vapid', enabled: b.enabled === true, config: b.config ?? {}, has_secret: typeof b.secret === 'string', version: 2, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.get(`${B}/settings/notification-policy/catalogue`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: CATALOGUE }); }),
  http.get(`${B}/settings/notification-policy`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().policy, tag(C().policy.version)); }),
  http.put(`${B}/settings/notification-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = C().policy, p = ver(request, cur.version); if (p) return p;
    const b = await body<NotificationPolicyInput & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs = validatePolicy(b); if (errs.length) return fields(...errs);
    // Security and system rows and the rate cap are System-Admin-only (no delegate) and need step-up.
    const sensitive = JSON.stringify(b.matrix.filter((m) => ['security', 'system'].includes(CATALOGUE.find((c) => c.code === m.type_code)!.category))) !== JSON.stringify(cur.matrix.filter((m) => ['security', 'system'].includes(CATALOGUE.find((c) => c.code === m.type_code)!.category)).map(({ mandatory: _m, ...x }) => (void _m, x)))
      || b.thresholds.rate_cap_per_hour !== cur.thresholds.rate_cap_per_hour;
    if (sensitive) {
      if (C().actingDelegate) return problem(403, 'delegate_forbidden', 'Only a System Admin acting without delegation may change this');
      if (!stepUpValid()) return stepUp();
    }
    C().policy = { ...cur, ...b, matrix: b.matrix, columns: b.columns ?? cur.columns, work_days: b.work_days_follow_calendar ? [0, 1, 2, 3, 4] : b.work_days ?? cur.work_days, version: cur.version + 1, updated_by: me() } as never; delete (C().policy as never as Record<string, unknown>).reason; save();
    return HttpResponse.json(C().policy, tag(C().policy.version));
  }),

  // Migration 0543: partial credit for in-progress tasks, off by default (M9: the GET handler was missing).
  http.get(`${B}/settings/partial-credit`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(PC, tag(PC.version)); }),
  http.put(`${B}/settings/partial-credit`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, PC.version); if (p) return p;
    const b = await body<{ enabled?: unknown; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'required' });
    PC = { enabled: b.enabled, version: PC.version + 1, updated_at: new Date().toISOString(), updated_by: me() };
    save();
    return HttpResponse.json(PC, tag(PC.version));
  }),

  // ENG-24 (0.15.3030): the unified notifications switch, off by default (in memory, reset with the module).
    http.get(`${B}/settings/notification-intelligence`, () => { const g = guard(); if (g) return g; const j = { ...notificationIntelligence, can_edit: isAdmin(), items: [], fatigue: null }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/notification-intelligence`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: boolean; fatigue_cap_per_day?: number; collapse_window_minutes?: number; urgent_score_floor?: number; kind_weights?: Record<string, number>; reason?: string }>(request);
    if (typeof b.enabled !== 'boolean' || !Number.isInteger(b.fatigue_cap_per_day) || (b.reason ?? '').trim().length < 3) return fields({ path: '/enabled', code: 'invalid' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, notificationIntelligence.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    Object.assign(notificationIntelligence, { enabled: b.enabled, fatigue_cap_per_day: b.fatigue_cap_per_day, collapse_window_minutes: b.collapse_window_minutes, urgent_score_floor: b.urgent_score_floor, kind_weights: b.kind_weights ?? {}, version: notificationIntelligence.version + 1, updated_at: new Date().toISOString() });
    save();
    const j = { ...notificationIntelligence, can_edit: isAdmin(), items: [], fatigue: null };
    return HttpResponse.json(j, tag(j.version));
  }),
http.get(`${B}/settings/notifications-module`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().notificationsModule, tag(C().notificationsModule.version)); }),
  http.put(`${B}/settings/notifications-module`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = C().notificationsModule, p = ver(request, cur.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    for (const k of Object.keys(b)) if (!['reason', 'enabled'].includes(k)) return fields({ path: `/${k}`, code: 'unknown_key' });
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'invalid' });
    const r = reasonErr(typeof b.reason === 'string' ? b.reason : undefined); if (r) return r;
    if (C().actingDelegate) return problem(403, 'delegate_forbidden', 'Only a System Admin acting without delegation may change this');
    if (!stepUpValid()) return stepUp();
    C().notificationsModule = { enabled: b.enabled, version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: me().id }; save();
    return HttpResponse.json(C().notificationsModule, tag(C().notificationsModule.version));
  }),

  // ------------------------------------------------------------------ log retention
  http.get(`${B}/settings/log-retention`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().retention, tag(C().retention.version)); }),
  http.put(`${B}/settings/log-retention`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = C().retention, p = ver(request, cur.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['reason', 'system_log_days', 'security_log_days', 'audit_log_days'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if (!int(b.system_log_days, 90, 3650)) errs.push({ path: '/system_log_days', code: 'below_minimum' });
    if (!int(b.security_log_days, 365, 3650)) errs.push({ path: '/security_log_days', code: 'below_minimum' });
    if (!int(b.audit_log_days, 365, 3650)) errs.push({ path: '/audit_log_days', code: 'below_minimum' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const reduced = (b.system_log_days as number) < cur.system_log_days || (b.security_log_days as number) < cur.security_log_days || (b.audit_log_days as number) < (cur.audit_log_days ?? 365);
    if (reduced && !stepUpValid()) return stepUp();
    C().retention = { ...cur, system_log_days: b.system_log_days as number, security_log_days: b.security_log_days as number, audit_log_days: b.audit_log_days as number, version: cur.version + 1, updated_by: me() };
    if (reduced) db().notifications.unshift({ id: crypto.randomUUID(), kind: 'system', title: 'Mandatory alert: log retention was reduced', created_at: new Date().toISOString(), read_at: null, link: '/admin/settings/retention' } as never);
    save();
    return HttpResponse.json(C().retention, tag(C().retention.version));
  }),

  // ------------------------------------------------------------------ legal hold (1844, off by default)
  http.get(`${B}/settings/log-legal-hold`, () => { const g = needAdmin(); if (g) return g; const lh = (C().legalHold ??= { enabled: false, scope: ['audit_log'], matter: '', hold_until: null, notify_on_release: true, active: false, version: 1, updated_at: null, updated_by: null }); return HttpResponse.json(lh, tag(lh.version)); }),
  http.put(`${B}/settings/log-legal-hold`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = (C().legalHold ??= { enabled: false, scope: ['audit_log'], matter: '', hold_until: null, notify_on_release: true, active: false, version: 1, updated_at: null, updated_by: null });
    const p = ver(request, cur.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['reason', 'enabled', 'scope', 'matter', 'hold_until', 'notify_on_release'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'invalid' });
    if (b.enabled && String(b.matter ?? '').trim().length < 3) errs.push({ path: '/matter', code: 'required' });
    if (b.enabled && (!Array.isArray(b.scope) || b.scope.length === 0)) errs.push({ path: '/scope', code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const weakened = cur.enabled && (!b.enabled || (Array.isArray(b.scope) && cur.scope.some((x) => !(b.scope as string[]).includes(x))));
    if (weakened && !stepUpValid()) return stepUp();
    C().legalHold = { enabled: b.enabled as boolean, scope: (b.scope as never) ?? cur.scope, matter: String(b.matter ?? cur.matter), hold_until: (b.hold_until as string | null) ?? null, notify_on_release: (b.notify_on_release as boolean) ?? true, active: !!(b.enabled && ((b.scope as string[]) ?? cur.scope).length > 0 && (!(b.hold_until as string | null) || new Date(b.hold_until as string) > new Date())), version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: me() };
    save();
    return HttpResponse.json(C().legalHold, tag(C().legalHold.version));
  }),

  // ------------------------------------------------------------------ staff field visibility (item 8)
  http.get(`${B}/staff-registry/visibility`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().visibility, tag(C().visibility.version)); }),
  http.put(`${B}/staff-registry/visibility`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ fields?: Record<string, unknown>; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!b.fields || !Object.keys(b.fields).length) return fields({ path: '/fields', code: 'required' });
    Object.assign(C().visibility.fields, b.fields); C().visibility.version += 1; save();
    return HttpResponse.json(C().visibility, tag(C().visibility.version));
  }),
  // -------------------------------------------------------------- staff registry list + create (9102)
  http.get(`${B}/staff-registry`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url).searchParams;
    const q = (u.get('q') ?? '').trim().toLowerCase(), team = u.get('team'), region = u.get('region'), status = u.get('status');
    const limit = Math.min(Number(u.get('limit') ?? 50), 200), start = Number(u.get('cursor') ?? 0);
    const all = STAFF.filter((s) =>
      (!q || `${s.employee_id} ${s.name_en} ${s.name_ar} ${s.email} ${s.phone}`.toLowerCase().includes(q)) &&
      (!team || s.team === team) && (!region || s.region === region) && (!status || s.status === status));
    return HttpResponse.json({ items: all.slice(start, start + limit).map((s) => ({ ...s, version: 1 })), page: { limit, next_cursor: start + limit < all.length ? String(start + limit) : null, total: all.length } });
  }),
  http.post(`${B}/staff-registry`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ employee_id?: string; name_en?: string; name_ar?: string; email?: string; phone?: string; position?: string; team?: string; region?: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const eid = (b.employee_id ?? '').trim();
    if (!/^[0-9]{4}$/.test(eid)) return fields({ path: '/employee_id', code: 'invalid' });
    if (STAFF.some((s) => s.employee_id === eid) || STAFF.some((s) => s.email.toLowerCase() === (b.email ?? '').toLowerCase()) || STAFF.some((s) => s.phone === b.phone)) return problem(409, 'duplicate', 'Another registry row has this employee ID, email or phone.');
    const row = { employee_id: eid, name_en: b.name_en ?? '', name_ar: b.name_ar ?? '', email: b.email ?? '', phone: b.phone ?? '', position: b.position ?? '', team: b.team ?? 'none', region: b.region ?? 'All', status: 'active', main_role: (b as Record<string, unknown>).main_role ?? null, notes: (b as Record<string, unknown>).notes ?? null, hidden_fields: (b as Record<string, unknown>).hidden_fields ?? [] };
    STAFF.push(row);
    return HttpResponse.json({ ...row, version: 1 }, { status: 201, headers: { ETag: '"1"' } });
  }),
  // -------------------------------------------------------------- staff status, bulk, import (9103)
  http.post(`${B}/staff-registry/bulk-deactivate`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ employee_ids?: string[]; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const done: unknown[] = []; const skipped: unknown[] = []; const failed: unknown[] = [];
    for (const id of [...new Set(b.employee_ids ?? [])]) {
      const row = STAFF.find((x) => x.employee_id === id);
      if (!row) failed.push({ employee_id: id, code: 'not_found', message: 'This employee ID is not in the staff registry.' });
      else if (row.status === 'inactive') skipped.push({ employee_id: id, code: 'invalid_transition', message: 'Already inactive.' });
      else { row.status = 'inactive'; done.push({ employee_id: id, version: 2, already_inactive: false, sessions_revoked: 0 }); }
    }
    save();
    return HttpResponse.json({ bulk_action_id: crypto.randomUUID(), summary: { requested: [...new Set(b.employee_ids ?? [])].length, done: done.length, skipped: skipped.length, failed: failed.length }, done, skipped, failed });
  }),
  http.get(`${B}/staff-registry/import/template`, () => {
    const g = needAdmin(); if (g) return g;
    return new HttpResponse('TPL-STAFF', { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="TPL-STAFF.xlsx"' } });
  }),
  http.post(`${B}/staff-registry/import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const form = await request.formData().catch(() => null);
    const mode = form?.get('mode') === 'apply' ? 'apply' : 'preview';
    const rows = [{ row_no: 2, employee_id: '9098', action: 'new', errors: [] }];
    if (mode === 'apply' && !STAFF.some((x) => x.employee_id === '9098')) {
      STAFF.push({ employee_id: '9098', name_en: 'Imported Staff', name_ar: 'موظف مستورد', email: 'imported.staff@example.com', phone: '+218 91 234 5698', position: 'Site Engineer', team: 'cw', region: 'Tripoli', status: 'active' });
      save();
    }
    return HttpResponse.json({ batch_id: mode === 'apply' ? crypto.randomUUID() : null, applied: mode === 'apply', template_id: 'TPL-STAFF', template_version: 1, summary: { new: 1, changed: 0, unchanged: 0, error: 0 }, rows });
  }),
  http.post(`${B}/staff-registry/:emp/deactivate`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const row = STAFF.find((x) => x.employee_id === params.emp);
    if (!row) return problem(404, 'not_found', 'Not in the registry');
    row.status = 'inactive'; save();
    return HttpResponse.json({ ...row, hidden_fields: [], version: 2 }, tag(2));
  }),
  http.post(`${B}/staff-registry/:emp/reactivate`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const row = STAFF.find((x) => x.employee_id === params.emp);
    if (!row) return problem(404, 'not_found', 'Not in the registry');
    row.status = 'active'; save();
    return HttpResponse.json({ ...row, hidden_fields: [], version: 3 }, tag(3));
  }),
  http.patch(`${B}/staff-registry/:emp`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!byIdSafe(params.emp as string)) return problem(404, 'not_found', 'Not in the registry');
    if (!stepUpValid()) return stepUp();
    const b = await body<{ hidden_fields?: string[]; reason?: string } & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.hidden_fields) C().hidden[params.emp as string] = b.hidden_fields;
    // 9102: the save door also takes the row fields; the mock applies them to the seeded row, as people_save_staff does.
    const row = STAFF.find((s) => s.employee_id === params.emp);
    if (row) { for (const k of ['name_en', 'name_ar', 'email', 'phone', 'position', 'team', 'region'] as const) if (typeof b[k] === 'string') row[k] = b[k] as string; const extra = row as unknown as Record<string, unknown>; for (const k of ['main_role', 'notes', 'hidden_fields']) if (k in b) extra[k] = b[k]; }
    save();
    return HttpResponse.json({ ...(row ?? { employee_id: params.emp }), hidden_fields: C().hidden[params.emp as string] ?? [], version: 2 });
  }),

  // ------------------------------------------------------------------ security log, integrity, jobs
  http.get(`${B}/security-log`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin() && viewer()?.key !== 'auditor') return problem(403, 'action_forbidden', 'Needs view_security_log');
    const u = new URL(request.url).searchParams, ev = (u.get('event') ?? '').split(',').filter(Boolean), q = (u.get('q') ?? '').toLowerCase(), from = u.get('from'), to = u.get('to'), out = u.get('outcome');
    C().secLogReads += 1; save(); // every read is audited server-side
    const items = SEC_FILTER({ ev, q, from, to, out }).map((e) => (isAdmin() ? e : { ...e, ip: null }));
    return page(items);
  }),
  http.post(`${B}/security-log/exports`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Needs the export grant');
    await request.json().catch(() => ({}));
    const id = `job-${crypto.randomUUID().slice(0, 8)}`; C().jobs[id] = { polls: 0 }; save();
    return HttpResponse.json({ id, kind: 'security_export', status: 'queued' }, { status: 202 });
  }),
  http.get(`${B}/jobs/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const j = C().jobs[params.id as string]; if (!j) return problem(404, 'not_found', 'Job not found');
    j.polls += 1; save();
    const done = j.polls >= 2;
    return HttpResponse.json({ id: params.id, kind: 'security_export', status: done ? 'done' : 'running', progress: done ? 1 : 0.5, result_file_id: done ? '9a000000-0000-4000-8000-000000000001' : null });
  }),
  http.get(`${B}/files/9a000000-0000-4000-8000-000000000001/download`, () => {
    const g = guard(); if (g) return g;
    return new HttpResponse('id,at,event,outcome\n', { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="security-log.csv"' } });
  }),
  ...(['audit', 'security'] as const).map((log) => http.get(`${B}/${log}-log/integrity`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url).searchParams, f = u.get('from_seq'), t = u.get('to_seq');
    if (f && t && Number(t) < Number(f)) return fields({ path: '/to_seq', code: 'before_from_seq' });
    const n = log === 'audit' ? 1842 : SEC_LOG_LEN(), broken = C().tampered && log === 'security';
    return HttpResponse.json({
      log, status: broken ? 'broken' : 'ok', row_count: n, first_seq: 1, last_seq: n, head_hash: (log === 'audit' ? 'a1' : 'b2').repeat(32), checked_at: new Date().toISOString(),
      breaks: broken ? [{ seq: 17, kind: 'hash_mismatch', expected_hash: 'c3'.repeat(32), found_hash: 'd4'.repeat(32) }] : [],
    });
  })),
  http.post(`${B}/__mock/tamper`, () => { C().tampered = true; save(); return new HttpResponse(null, { status: 204 }); }),
  http.post(`${B}/__mock/acting-delegate`, async ({ request }) => { C().actingDelegate = !!(await body<{ on?: boolean }>(request)).on; save(); return new HttpResponse(null, { status: 204 }); }),

  // ------------------------------------------------------------------ online now
  http.get(`${B}/sessions/active`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url).searchParams, st = u.get('status'), q = (u.get('q') ?? '').toLowerCase(), now = Date.now();
    const items = C().sessions.map((s) => ({
      session_id: s.id, user: ref(s.emp), status: s.idleMin < 5 ? 'online' : 'idle', last_activity_at: new Date(now - s.idleMin * 60_000).toISOString(), current_screen: s.screen,
      signed_in_at: new Date(now - 3 * 3600e3).toISOString(), client_type: s.client, ip: `10.20.1.${s.emp.slice(-2)}`, is_current: !!s.current && s.emp === viewer()!.employee_id,
    })).filter((s) => (!st || s.status === st) && (!q || `${s.user.display_name} ${s.user.employee_id}`.toLowerCase().includes(q)));
    return page(items);
  }),
  http.post(`${B}/sessions/:id/revoke`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const s = C().sessions.find((x) => x.id === params.id); if (!s) return problem(404, 'not_found', 'Session not found');
    if (s.current && s.emp === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'Use sign out for your own session');
    if (!stepUpValid()) return stepUp();
    const r = reasonErr((await body<{ reason?: string }>(request)).reason); if (r) return r;
    C().sessions = C().sessions.filter((x) => x.id !== s.id); save();
    return HttpResponse.json({ user: ref(s.emp), revoked_count: 1 });
  }),
  http.post(`${B}/users/:uid/sessions/revoke`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const rows = C().sessions.filter((x) => uid(x.emp) === params.uid && !(x.current && x.emp === viewer()!.employee_id));
    if (!C().sessions.some((x) => uid(x.emp) === params.uid)) return problem(404, 'not_found', 'User has no sessions');
    if (!stepUpValid()) return stepUp();
    const r = reasonErr((await body<{ reason?: string }>(request)).reason); if (r) return r;
    C().sessions = C().sessions.filter((x) => !rows.includes(x)); save();
    return HttpResponse.json({ user: ref(rows[0]?.emp ?? '1001'), revoked_count: rows.length });
  }),
  http.get(`${B}/pmo/risks/appetite/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false, currency: 'USD', appetite_statement: '', max_exposure_amount: 0, max_single_risk_amount: 0, max_critical_risks: 0, reserve_method: 'expected_monetary_value', contingency_pct: 10, management_reserve_pct: 5, review_cadence_days: 30 }, version: 1, updated_at: null }); }),
  http.put(`${B}/pmo/risks/appetite/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ settings?: object; reason?: string; version?: number }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ settings: b.settings, version: (b.version ?? 1) + 1, updated_at: new Date().toISOString() }); }),
  http.get(`${B}/settings/pmo-exports`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoExportView()); }),
  http.put(`${B}/settings/pmo-exports`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const values = { ...b }; delete values.reason;
    pmoExportState = { ...pmoExportState, ...values, pdf_chromium_path: values.pdf_chromium_path === undefined ? pmoExportState.pdf_chromium_path : (typeof values.pdf_chromium_path === 'string' && values.pdf_chromium_path.trim() ? values.pdf_chromium_path.trim() : null), updated_at: new Date().toISOString(), updated_by: null, version: pmoExportState.version + 1, can_edit: true } as typeof pmoExportState;
    return HttpResponse.json(pmoExportView());
  }),
  http.post(`${B}/settings/pmo-exports/pdf-test`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ pdf_engine_enabled?: boolean; pdf_chromium_path?: string | null; pdf_no_sandbox?: boolean }>(request);
    const enabled = b.pdf_engine_enabled ?? pmoExportState.pdf_engine_enabled;
    const path = b.pdf_chromium_path === undefined ? pmoExportState.pdf_chromium_path : (b.pdf_chromium_path || null);
    if (enabled === false) return HttpResponse.json({ ok: false, detail: 'The PDF engine is switched off. Activate it in Settings > PMO export, then test again.' });
    if (path !== null && (!/^\/[A-Za-z0-9._/-]+$/.test(path) || path.includes('..'))) return HttpResponse.json({ ok: false, detail: 'The PDF engine (Chromium on the server) was not found at the entered path or the usual paths.' });
    return HttpResponse.json({ ok: true, bytes: 2048 });
  }),
  http.delete(`${B}/settings/pmo-exports/pdf-engine`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const r = reasonErr((await body<{ reason?: string }>(request)).reason); if (r) return r;
    pmoExportState = { ...pmoExportState, pdf_engine_enabled: false, pdf_chromium_path: null, pdf_no_sandbox: false, updated_at: new Date().toISOString(), updated_by: null, version: pmoExportState.version + 1, can_edit: true };
    return HttpResponse.json(pmoExportView());
  }),
  http.post(`${B}/pmo/exports/site-package`, async ({ request }) => { const g = guard(); if (g) return g; const b = await body<{ site_id: string; format?: string }>(request); return HttpResponse.json({ id: '00000000-0000-4000-8000-0000000000b1', kind: 'pmo_export', export_kind: 'site_package', format: b.format ?? 'pdf', parts: ['tasks'], site_id: b.site_id, site_code: 'S-001', status: 'queued', progress: 0, row_count: null, created_at: new Date().toISOString(), finished_at: null, expires_at: null }, { status: 202 }); }),
  http.post(`${B}/pmo/exports/bulk`, async ({ request }) => { const g = guard(); if (g) return g; const b = await body<{ site_ids: string[]; format?: string }>(request); return HttpResponse.json({ id: '00000000-0000-4000-8000-0000000000b2', kind: 'pmo_export', export_kind: 'bulk', format: b.format ?? 'pdf', parts: ['tasks'], site_ids: b.site_ids, skipped: [], status: 'queued', progress: 0, row_count: null, created_at: new Date().toISOString(), finished_at: null, expires_at: null }, { status: 202 }); }),
  http.get(`${B}/pmo/exports`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [], page: { limit: 50, next_cursor: null } }); }),
  http.get(`${B}/pmo-integration/connectors`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoConnectorsView()); }),
  http.patch(`${B}/pmo-integration/connectors/:key`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const c = pmoConnectors.find((x) => x.key === params.key); if (!c) return problem(404, 'not_found', 'Unknown connector');
    const b = await body<{ state?: string; health?: string; error_code?: string | null; error_message?: string | null; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!['pending', 'active', 'paused', 'down', 'not_configured'].includes(b.state ?? '')) return problem(422, 'validation', 'Unknown connector state');
    if (!['ok', 'degraded', 'down', 'unknown'].includes(b.health ?? '')) return problem(422, 'validation', 'Unknown connector health');
    if (b.error_code != null && !['unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured'].includes(b.error_code)) return problem(422, 'validation', 'Unknown connector error code');
    if (b.state === 'active' && b.health === 'ok' && b.error_code) return problem(422, 'validation', 'An active and healthy connector carries no error');
    if (b.error_code && !(b.error_message ?? '').trim()) return problem(422, 'validation', 'An error message is required with an error code');
    c.state = b.state as PmoMockConnector['state']; c.health = b.health as PmoMockConnector['health'];
    c.error_code = b.error_code ?? null; c.error_message = b.error_code ? (b.error_message ?? null) : null;
    c.error_since = c.error_code ? (c.error_since ?? new Date().toISOString()) : null;
    if (c.state === 'active') c.last_seen_at = new Date().toISOString();
    c.updated_at = new Date().toISOString();
    c.admin_set = true;
    return HttpResponse.json(pmoConnectorView(c));
  }),
  http.get(`${B}/pmo-integration/wiring`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoWiringView()); }),
  http.post(`${B}/pmo-integration/wiring/verify`, () => { const g = guard(); if (g) return g; const at = new Date().toISOString(); for (const m of PMO_WIRING_MODULES) pmoWiringChecks.unshift({ id: `chk-${pmoWiringChecks.length}`, checked_at: at, checked_by: null, kind: 'module', item_key: m.key, status: m.status, detail: m.detail, evidence: m.evidence }); for (const l of PMO_WIRING_LINKS) pmoWiringChecks.unshift({ id: `chk-${pmoWiringChecks.length}`, checked_at: at, checked_by: null, kind: 'link', item_key: l.key, status: l.status, detail: l.detail, evidence: l.evidence }); return HttpResponse.json(pmoWiringView()); }),
  http.get(`${B}/pmo-integration/wiring/checks`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: pmoWiringChecks.slice(0, 100) }); }),
  http.get(`${B}/pmo-integration/error-states`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoErrorStatesView()); }),
  // ------------------------------------------------------------------ pmo baseline (PMO bundle J-3, contracts 0.15.9680-0.15.9686)
  http.get(`${B}/pmo-baseline/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pbStatus()); }),
  http.get(`${B}/pmo-baseline/versions`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ versions: [...PB().versions].reverse() }); }),
  http.get(`${B}/pmo-baseline/versions/:id`, ({ params }) => { const g = guard(); if (g) return g; const v = PB().versions.find((x) => x.id === params.id); if (!v) return problem(404, 'not_found', 'Baseline version not found'); return HttpResponse.json(v); }),
  http.post(`${B}/pmo-baseline/versions/draft`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ label?: string; reason?: string; cut_off_date?: string | null; project_id?: string | null; seed?: string }>(request);
    if ((b.label ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A label of at least 3 characters is required');
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const approved = [...s.versions].reverse().find((v) => v.status === 'approved');
    const v: PmoBaselineVersionRow = { id: crypto.randomUUID(), version: Math.max(...s.versions.map((x) => x.version)) + 1, label: b.label ?? '', status: 'draft', cut_off_date: b.cut_off_date ?? null, approved_at: null, approved_by: null, project_id: b.project_id ?? null, entries: b.seed === 'proposal' ? [] : (approved?.entries.map((e) => ({ ...e })) ?? []), costs: [] };
    s.versions.push(v);
    return HttpResponse.json(v, { status: 201 });
  }),
  http.post(`${B}/pmo-baseline/versions/:id/entries`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ site_id?: string; milestone_code?: string; baseline_date?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft version can be edited');
    const code = b.milestone_code ?? 'MS1';
    if (b.baseline_date) {
      const prev = v.entries.filter((e) => e.site_id === b.site_id && e.baseline_date !== null && e.milestone_code < code).sort((x, y) => y.milestone_code.localeCompare(x.milestone_code))[0];
      if (prev && prev.baseline_date !== null && b.baseline_date < prev.baseline_date) return problem(422, 'validation_failed', 'A milestone date must not be earlier than the previous milestone date.');
    }
    v.entries = v.entries.filter((e) => !(e.site_id === b.site_id && e.milestone_code === code));
    v.entries.push({ site_id: b.site_id ?? '', milestone_code: code, baseline_date: b.baseline_date ?? null });
    return HttpResponse.json(v);
  }),
  http.post(`${B}/pmo-baseline/versions/:id/approve`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; cut_off_date?: string | null }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft version can be approved');
    const cut = b.cut_off_date ?? v.cut_off_date;
    if (!cut) return problem(422, 'validation_failed', 'A cut-off date is required before approval.');
    if (v.entries.length === 0) return problem(422, 'validation_failed', 'A baseline version with no entries cannot be approved.');
    for (const o of s.versions) if (o.status === 'approved') o.status = 'superseded';
    v.status = 'approved'; v.cut_off_date = cut; v.approved_at = new Date().toISOString(); v.approved_by = 'pm';
    return HttpResponse.json(v);
  }),
  http.post(`${B}/pmo-baseline/versions/:id/costs`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ site_id?: string; currency?: string; planned_cost?: number; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft version can be edited');
    v.costs = v.costs.filter((c) => !(c.site_id === b.site_id && c.currency === b.currency));
    v.costs.push({ site_id: b.site_id ?? '', currency: b.currency ?? 'LYD', planned_cost: b.planned_cost ?? 0 });
    return HttpResponse.json(v);
  }),
  http.post(`${B}/pmo-baseline/versions/:id/match-costs`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'approved') return problem(422, 'validation_failed', 'Only an approved version can be matched');
    if (!v.cut_off_date) return problem(422, 'validation_failed', 'The version has no cut-off date, so there is no data date to match against.');
    let matched = 0;
    for (const c of v.costs) {
      const period = s.periods.find((p) => p.currency === c.currency && p.start_date <= v.cut_off_date! && v.cut_off_date! <= p.end_date && p.status === 'open');
      const existing = s.matches.find((m) => m.version_id === v.id && m.site_id === c.site_id && m.currency === c.currency);
      const row: PmoCostMatchRow = existing ?? { version_id: v.id, site_id: c.site_id, currency: c.currency, planned_cost: c.planned_cost, actual_invoices: 0, actual_labour: null, labour_hours: 0, labour_cost_complete: true, actual_cost: 0, variance: 0, period_id: null };
      row.planned_cost = c.planned_cost; row.period_id = period?.id ?? null; row.actual_cost = row.actual_invoices + (row.actual_labour ?? 0); row.variance = row.actual_cost - row.planned_cost;
      if (!existing) s.matches.push(row);
      matched += 1;
    }
    return HttpResponse.json({ version_id: v.id, cut_off_date: v.cut_off_date, matched });
  }),
  http.get(`${B}/pmo-baseline/evm/:site_id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), status: 'valid', reasons: [], warnings: [], baseline_version_id: '11111111-1111-4111-8111-111111111111', cut_off_date: '2026-03-01', period_id: '44444444-4444-4444-8444-444444444444', currency: 'LYD', planned: 100000, earned: 50000, actual: 40000, cpi: 1.25, spi: 1, eac: 80000, vac: 20000, progress_pct: 50, as_of: '2026-03-01', currencies: [{ currency: 'LYD', planned: 100000, earned: 50000, actual: 40000, cpi: 1.25, spi: 1, eac: 80000, vac: 20000 }] }); }),
  http.get(`${B}/pmo-baseline/evm/:site_id/availability`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), available: true, reasons: [], warnings: [] }); }),
  http.get(`${B}/pmo-baseline/progress/:site_id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), total: 2, done: 1, progress_pct: 50, as_of: '2026-03-01' }); }),
  http.get(`${B}/pmo-baseline/actuals/:site_id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), completion_pct: 50, tasks_total: 2, tasks_done: 1, hours_total: 2, hours_without_rate: 0, labour_by_currency: [{ currency: 'LYD', hours: 2, cost: 100 }], default_rate_hours: 0, default_rate_cost: null, cost_available: true, weeks_approved: 1, weeks_submitted_not_approved: 0, tasks: [], as_of: '2026-03-01' }); }),
  http.get(`${B}/pmo-baseline/periods`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ periods: [...PB().periods] }); }),
  http.get(`${B}/pmo-baseline/periods/match`, ({ request }) => { const g = guard(); if (g) return g; const u = new URL(request.url); const date = u.searchParams.get('date') ?? ''; const currency = u.searchParams.get('currency') ?? ''; const p = PB().periods.find((x) => x.currency === currency && x.start_date <= date && date <= x.end_date); return HttpResponse.json({ period: p ?? null }); }),
  http.post(`${B}/pmo-baseline/periods`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ code?: string; label?: string; start_date?: string; end_date?: string; currency?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(b.code ?? '')) return problem(422, 'validation_failed', 'The period code must start with a letter or digit and use only capitals, digits, dash and underscore');
    const s = PB();
    if (s.periods.some((p) => p.code === b.code)) return problem(422, 'validation_failed', 'The period code is already in use');
    if (s.periods.some((p) => p.currency === b.currency && (b.start_date ?? '') <= p.end_date && (b.end_date ?? '') >= p.start_date)) return problem(422, 'validation_failed', 'The period overlaps an existing period for the same currency');
    const row: PmoFinancialPeriodRow = { id: crypto.randomUUID(), code: b.code ?? '', label: b.label ?? '', start_date: b.start_date ?? '', end_date: b.end_date ?? '', currency: b.currency ?? 'LYD', status: 'open', created_at: new Date().toISOString() };
    s.periods.push(row);
    return HttpResponse.json(row, { status: 201 });
  }),
  http.post(`${B}/pmo-baseline/periods/:id/close`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const p = s.periods.find((x) => x.id === params.id);
    if (!p) return problem(404, 'not_found', 'Financial period not found');
    if (p.status !== 'open') return problem(422, 'validation_failed', 'Only an open period can be closed');
    p.status = 'closed';
    return HttpResponse.json(p);
  }),
  http.post(`${B}/pmo-baseline/person-rates`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ person_id?: string; hourly_rate?: number; currency?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const row: PmoPersonRateRow = { person_id: b.person_id ?? '', hourly_rate: b.hourly_rate ?? 0, currency: b.currency ?? 'LYD', updated_at: new Date().toISOString() };
    s.rates = s.rates.filter((r) => r.person_id !== row.person_id);
    s.rates.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/pmo-baseline/scenarios`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ scenarios: [...PB().scenarios] }); }),
  http.get(`${B}/pmo-baseline/scenarios/:id`, ({ params }) => { const g = guard(); if (g) return g; const x = PB().scenarios.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Scenario not found'); return HttpResponse.json(x); }),
  http.post(`${B}/pmo-baseline/scenarios`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ code?: string; kind?: string; label?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(b.code ?? '')) return problem(422, 'validation_failed', 'The scenario code must start with a lowercase letter or digit and use only lowercase, digits, dash and underscore');
    const s = PB();
    if (s.scenarios.some((x) => x.code === b.code)) return problem(422, 'validation_failed', 'The scenario code is already in use');
    const row: PmoScenarioRow = { id: crypto.randomUUID(), code: b.code ?? '', kind: (b.kind ?? 'combined') as PmoScenarioRow['kind'], label: b.label ?? '', status: 'draft', refs: [], created_at: new Date().toISOString() };
    s.scenarios.push(row);
    return HttpResponse.json(row, { status: 201 });
  }),
  http.post(`${B}/pmo-baseline/scenarios/:id/links`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ source_kind?: string; source_id?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const x = s.scenarios.find((v) => v.id === params.id);
    if (!x) return problem(404, 'not_found', 'Scenario not found');
    if (x.status === 'archived') return problem(422, 'validation_failed', 'An archived scenario cannot be linked');
    if (x.refs.some((r) => r.source_kind === b.source_kind && r.source_id === b.source_id)) return problem(422, 'validation_failed', 'The scenario already links this source');
    x.refs.push({ id: crypto.randomUUID(), source_kind: (b.source_kind ?? 'funding') as PmoScenarioRefRow['source_kind'], source_id: b.source_id ?? '', created_at: new Date().toISOString() });
    return HttpResponse.json(x);
  }),
  http.post(`${B}/pmo-baseline/scenarios/:id/status`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ status?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const x = s.scenarios.find((v) => v.id === params.id);
    if (!x) return problem(404, 'not_found', 'Scenario not found');
    const next = b.status ?? x.status;
    if (next === 'archived' && x.status !== 'active') return problem(422, 'validation_failed', 'Only an active scenario can be archived');
    if (next === 'active' && x.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft scenario can be activated');
    x.status = next as PmoScenarioRow['status'];
    return HttpResponse.json(x);
  }),
  http.get(`${B}/pmo-baseline/evm/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false, currency: 'USD', variance_threshold_pct: 10, variance_threshold_amount: 0, require_variance_narrative: true, eac_method: 'cpi_spi', forecast_methods: ['cpi', 'cpi_spi', 'budget_rate', 'bottom_up'] }, version: 1, updated_at: null }); }),
  http.post(`${B}/pmo-baseline/evm/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ settings?: object; reason?: string; version?: number }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ settings: b.settings, version: (b.version ?? 1) + 1, updated_at: new Date().toISOString() }); }),
  http.post(`${B}/pmo-baseline/evm-records/:kind`, async ({ params, request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ reason?: string }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ kind: String(params.kind), saved: true }); }),
  http.get(`${B}/pmo-baseline/plc-budget/budgets`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/pmo-baseline/plc-budget/assess`, async () => { const g = guard(); if (g) return g; return HttpResponse.json({ writes: false }); }),
  http.post(`${B}/pmo-baseline/procurement-match/assess`, async () => { const g = guard(); if (g) return g; return HttpResponse.json({ writes: false }); }),
  http.post(`${B}/pmo-baseline/plc-budget/budgets`, async () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 }); }),
  http.post(`${B}/pmo-baseline/plc-budget/budgets/:id/drawdown`, async ({ params }) => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ id: params.id }); }),
  http.post(`${B}/pmo-baseline/plc-governance/layer`, async () => { const g = guard(); if (g) return g; return HttpResponse.json({ layer: null }); }),
  http.get(`${B}/pmo-baseline/counters`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pbCounters()); }),
  http.post(`${B}/pmo-baseline/rollup`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ project_ids?: string[] | null }>(request);
    const s = PB();
    const ids = b.project_ids ?? null;
    const projects = (ids ?? [null]).map((pid) => {
      const versions = s.versions.filter((v) => v.project_id === pid);
      const sites = [...new Set(versions.flatMap((v) => v.entries.map((e) => e.site_id)))];
      return { project_id: pid, versions: versions.length, sites: sites.length, sites_with_approved_baseline: sites.length, evm_valid: 0, evm_unavailable: 0, planned_cost: 0, actual_cost: 0 };
    });
    return HttpResponse.json({ projects, j1_pending: true, totals: { projects: projects.length, sites: projects.reduce((n, p) => n + p.sites, 0), evm_valid: 0, evm_unavailable: 0 } });
  }),

  // ------------------------------------------------------------------ N-140 Ask (migration 3210, contract 0.15.3210): the guarded ask.features, off by default
  http.get(`${B}/ask/features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(askPublic()); }),
  http.post(`${B}/ask`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!askState.enabled) return problem(403, 'action_forbidden', 'Ask is off');
    const b = (await request.json()) as { question?: string; confirmed?: { screen: string; filter: unknown; note?: string } };
    const q = (b.question ?? '').trim();
    if (q.length < 2) return fields({ path: '/question', code: 'too_short' });
    if (q.length > askState.max_question_chars) return fields({ path: '/question', code: 'too_long' });
    const bundle = (engine: string, narrative: string | null) => ({
      narrative,
      table: engine === 'search' ? { columns: ['group', 'title', 'href'], rows: [['site', 'GM117', '/sites/00000000-0000-4000-8000-000000000117']] } : null,
      chart: engine === 'digest' ? { kind: 'bar', series: [{ label: 'Weekly status missing', value: 2 }] } : null,
      query_plan: { engine, understood: q, filters: {}, selection_count: 0, surface: null, screen: null, period: null, requires_confirmation: false, steps: ['understand', 'execute_as_caller', 'cite_sources'] },
      preview: { kind: 'answer', requires_confirmation: false },
      quick_actions: [
        { key: 'compare_period', label_en: 'Compare with last period', label_ar: 'قارن بالفترة الماضية', kind: 'follow_up', question: 'what about last period?' },
        { key: 'digest', label_en: 'What happened this week', label_ar: 'ماذا حدث هذا الأسبوع', kind: 'follow_up', question: 'what happened this week' },
      ],
      followups: [],
      context: (b as { context?: unknown }).context ?? null,
      state: { engine, term: null, period: null, filters: {}, selection_count: 0, surface: null },
    });
    if (/^(how many|count|كم|عدد)\??$/i.test(q))
      return HttpResponse.json({
        engine: 'clarification', resolved: { engine: 'clarification' }, confirm_query: askState.confirm_query,
        clarification: { needed: true, reason: 'count_without_object', options: [
          { key: 'sites', label_en: 'Sites', label_ar: 'المواقع', question: 'how many sites' },
          { key: 'kpi', label_en: 'Indicators', label_ar: 'المؤشرات', question: 'progress this week' },
        ] },
        ...bundle('clarification', null),
      });
    // 3230: the anomaly digest (the caller's own alert-rule notifications, grouped; flags from the strip)
    if (/digest|summary|what happened|ملخص|موجز/i.test(q))
      return HttpResponse.json({
        engine: 'digest', resolved: { engine: 'digest', days: 7 }, confirm_query: askState.confirm_query,
        digest: { days: 7, total: 2, items: [{ title: 'Weekly status missing', fires: 2, last_fired_at: new Date().toISOString(), link: '/dashboard' }] },
        checks: [], hints: ['checks_clear'], text: 'Alerts in the last 7 days: 2.', ...bundle('digest', 'Alerts in the last 7 days: 2.'),
      });
    // 3220: the local-model tier - a generated query waits for the caller to echo it back as `confirmed`
    if (askState.tier === 'local_model') {
      if (b.confirmed)
        return HttpResponse.json({
          engine: 'model', resolved: { engine: 'model', screen: b.confirmed.screen, note: b.confirmed.note ?? null }, confirm_query: askState.confirm_query,
          count: { screen: 'sites', total: 3, sample: [{ title: 'GM117 - GM117 Tripoli', href: '/sites/00000000-0000-4000-8000-000000000117' }] },
          links: [{ key: 'sites', href: '/sites' }], text: 'Matching sites: 3.', ...bundle('model', 'Matching sites: 3.'),
        });
      return HttpResponse.json({
        engine: 'model', resolved: { engine: 'model', screen: 'sites', note: 'Sites in progress' }, confirm_query: true, pending: true,
        generated: { screen: 'sites', filter: { op: 'and', items: [{ field: 'overall_status', operator: 'is', value: 'in_progress' }] }, note: 'Sites in progress' },
      });
    }
    return HttpResponse.json({
      engine: 'search', resolved: { term: q }, confirm_query: askState.confirm_query,
      groups: [{ type: 'site', total: 1, items: [{ title: 'GM117', subtitle: 'Tripoli', href: '/sites/00000000-0000-4000-8000-000000000117' }] }],
      links: [{ key: 'dashboard', href: '/dashboard' }], text: 'GM117', ...bundle('search', 'GM117'),
    });
  }),
  http.post(`${B}/ask/extensions`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!askState.enabled) return problem(403, 'action_forbidden', 'Ask is off');
    const b = (await request.json()) as { action?: string; mode?: string; text?: string; rating?: string; target?: string };
    if (b.action === 'feedback') return HttpResponse.json({ action: 'feedback', recorded: true });
    const ext = askState.extensions as unknown as Record<string, { enabled?: boolean }>;
    if (!ext[b.action ?? '']?.enabled) return problem(403, 'action_forbidden', 'Extension is off');
    if (b.action === 'writing') return HttpResponse.json({ action: 'writing', mode: b.mode ?? 'draft', status: 'draft', draft: b.text ?? '', is_draft: true });
    if (b.action === 'report_from_chat') return HttpResponse.json({ action: 'report_from_chat', format: 'markdown', report: '# Ask report' });
    if (b.action === 'convert') return HttpResponse.json({ action: 'convert', proposal: { target: b.target ?? 'task' }, wiring: { status: 'proposal_only', door: null } });
    if (b.action === 'save_share') return HttpResponse.json({ action: 'save_share', op: 'save', saved: { id: '00000000-0000-4000-8000-000000000901', shared: false } });
    return HttpResponse.json({ action: b.action });
  }),
  http.get(`${B}/ask/shared/:token`, () => {
    const g = guard(); if (g) return g;
    return problem(404, 'not_found', 'This shared Ask chat does not exist, has expired, or is not shared with you.');
  }),
  http.get(`${B}/settings/ask-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(askView(), tag(askState.version)); }),
  http.put(`${B}/settings/ask-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, askState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; tier?: string; audit_all?: boolean; confirm_query?: boolean; max_question_chars?: number; daily_questions_per_user?: number; require_citations?: boolean; answer_language?: 'auto' | 'ar' | 'en'; extensions?: typeof askState.extensions; experience?: typeof askState.experience; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.tier !== undefined && b.tier !== 'deterministic' && b.tier !== 'local_model') errs.push({ path: '/tier', code: 'invalid' });
    // 3240: local_model runs through AI only; no Ask-side endpoint is required or stored.
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    askState = {
      version: askState.version + 1,
      enabled: b.enabled ?? askState.enabled,
      tier: (b.tier ?? askState.tier) as 'deterministic' | 'local_model',
      audit_all: b.audit_all ?? askState.audit_all,
      confirm_query: b.confirm_query ?? askState.confirm_query,
      extensions: b.extensions ?? askState.extensions,
      experience: b.experience ?? askState.experience,
      max_question_chars: b.max_question_chars ?? askState.max_question_chars,
      daily_questions_per_user: b.daily_questions_per_user ?? askState.daily_questions_per_user,
      require_citations: b.require_citations ?? askState.require_citations,
      answer_language: b.answer_language ?? askState.answer_language,
      updated_at: new Date().toISOString(),
    };
    return HttpResponse.json(askView(), tag(askState.version));
  }),
  // ------------------------------------------------------------------ sales readiness (PMO bundle J-5, contracts 0.15.9960-0.15.9965)
  http.get(`${B}/sales-readiness/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json(srStatus()); }),
  http.get(`${B}/sales-readiness/installation/runs`, () => { const g = guard(); if (g) return g; return HttpResponse.json([...SR().runs].reverse()); }),
  http.post(`${B}/sales-readiness/installation/runs`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; from_version?: string; to_version?: string; status?: string; backup_ref?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const run: SalesReadinessRun = { id: crypto.randomUUID(), kind: (b.kind ?? 'upgrade') as 'upgrade' | 'rollback', from_version: b.from_version ?? s.installed_version, to_version: b.to_version ?? s.installed_version, status: (b.status ?? 'ok') as SalesReadinessRun['status'], backup_ref: b.backup_ref ?? null, reason: b.reason ?? '', recorded_at: new Date().toISOString(), recorded_by: null };
    s.runs.push(run);
    if (run.status === 'ok') s.installed_version = run.to_version;
    return HttpResponse.json(run);
  }),
  http.get(`${B}/sales-readiness/license`, () => { const g = guard(); if (g) return g; return HttpResponse.json(SR().license); }),
  http.post(`${B}/sales-readiness/license/activate`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ key?: string; issued_to?: string; expires_at?: string | null; reason?: string }>(request);
    if (!/^SHAM-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(b.key ?? '')) return problem(422, 'validation_failed', 'The license key must look like SHAM-XXXX-XXXX-XXXX-XXXX');
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    s.license = { activated: true, status: 'active', issued_to: b.issued_to ?? '', expires_at: b.expires_at ?? null, activated_at: new Date().toISOString(), fingerprint_prefix: '00000000', expiry_reminder_days: 30 };
    return HttpResponse.json(s.license);
  }),
  http.post(`${B}/sales-readiness/license/revoke`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    s.license = { ...s.license, status: 'revoked' };
    return HttpResponse.json(s.license);
  }),
  http.get(`${B}/sales-readiness/setup`, () => { const g = guard(); if (g) return g; const st = srStatus().setup; return HttpResponse.json(st); }),
  http.post(`${B}/sales-readiness/setup/step`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ step?: string; status?: string; choice?: string | null; detail?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.steps.find((x) => x.step === b.step);
    if (!row) return problem(422, 'validation_failed', 'Unknown setup step');
    row.status = (b.status ?? 'done') as SalesReadinessStep['status']; row.choice = b.choice ?? null; row.detail = b.detail ?? null; row.updated_at = new Date().toISOString();
    return HttpResponse.json(row);
  }),
  http.post(`${B}/sales-readiness/setup/complete`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const missing = (['domain', 'branding', 'identity', 'mfa'] as const).filter((st) => s.steps.find((x) => x.step === st)?.status !== 'done');
    if (missing.length) return problem(422, 'validation_failed', `Required steps are still missing: ${missing.join(', ')}`);
    s.completed_at = new Date().toISOString();
    return HttpResponse.json(srStatus().setup);
  }),
  http.get(`${B}/sales-readiness/backups`, () => { const g = guard(); if (g) return g; const s = SR(); return HttpResponse.json({ status: srStatus().backups, runs: [...s.backups].reverse(), restores: [...s.restores].reverse() }); }),
  http.post(`${B}/sales-readiness/backups/record`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; location?: string; size_bytes?: number | null; checksum?: string | null; status?: string; started_at?: string | null; finished_at?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row: SalesReadinessBackupRow = { id: crypto.randomUUID(), kind: (b.kind ?? 'full') as 'full' | 'incremental', location: b.location ?? '', size_bytes: b.size_bytes ?? null, checksum: b.checksum ?? null, status: (b.status ?? 'ok') as 'ok' | 'failed' | 'running', started_at: b.started_at ?? new Date().toISOString(), finished_at: b.finished_at ?? null, recorded_at: new Date().toISOString(), recorded_by: null };
    s.backups.push(row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/sales-readiness/backups/:id/drill`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ result?: string; note?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    if (!s.backups.find((x) => x.id === params.id)) return problem(404, 'not_found', 'Backup not found');
    const row: SalesReadinessRestoreRow = { id: crypto.randomUUID(), backup_id: String(params.id), kind: 'drill', status: (b.result ?? 'ok') as 'ok' | 'failed', requested_at: new Date().toISOString(), finished_at: new Date().toISOString(), note: b.note ?? null, requested_by: null };
    s.drills.push(row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/sales-readiness/backups/:id/restore-request`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    if (!s.backups.find((x) => x.id === params.id)) return problem(404, 'not_found', 'Backup not found');
    const row: SalesReadinessRestoreRow = { id: crypto.randomUUID(), backup_id: String(params.id), kind: 'restore', status: 'requested', requested_at: new Date().toISOString(), finished_at: null, note: null, requested_by: null };
    s.restores.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/sales-readiness/audit/exports`, () => { const g = guard(); if (g) return g; const s = SR(); return HttpResponse.json({ exports: [...s.exports].reverse(), seals: [...s.seals].reverse() }); }),
  http.post(`${B}/sales-readiness/audit/export`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ since?: string; until?: string; format?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = { id: crypto.randomUUID(), since: b.since ?? '2026-12-01T00:00:00.000Z', until: b.until ?? '2026-12-11T00:00:00.000Z', format: (b.format ?? 'json') as 'json' | 'csv', first_id: 1, last_id: 0, row_count: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', exported_at: new Date().toISOString(), exported_by: null };
    s.exports.push(row);
    return HttpResponse.json({ export_id: row.id, since: row.since, until: row.until, format: row.format, row_count: row.row_count, sha256: row.sha256, rows: [] });
  }),
  http.post(`${B}/sales-readiness/audit/exports/:id/verify`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.exports.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'Export not found');
    return HttpResponse.json({ export_id: row.id, matches: true, stored_sha256: row.sha256, recomputed_sha256: row.sha256, stored_row_count: row.row_count, row_count: row.row_count });
  }),
  http.post(`${B}/sales-readiness/audit/seal`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = { id: crypto.randomUUID(), sealed_from: '2026-12-10T00:00:00.000Z', sealed_to: new Date().toISOString(), first_id: 1, last_id: 0, row_count: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', sealed_at: new Date().toISOString(), sealed_by: null };
    s.seals.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/sales-readiness/support/sla`, () => { const g = guard(); if (g) return g; const s = SR(); return HttpResponse.json({ default_plan: s.sla_default, policies: s.sla.map((x) => ({ plan: x.plan, response_hours_critical: x.response_hours.critical, response_hours_high: x.response_hours.high, response_hours_medium: x.response_hours.medium, response_hours_low: x.response_hours.low, resolution_hours_critical: x.resolution_hours.critical, resolution_hours_high: x.resolution_hours.high, resolution_hours_medium: x.resolution_hours.medium, resolution_hours_low: x.resolution_hours.low, business_hours: x.business_hours, channels: x.channels, updated_at: '2026-12-11T00:00:00.000Z' })) }); }),
  http.put(`${B}/sales-readiness/support/sla/:plan`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ response_hours?: SalesReadinessSlaHours; resolution_hours?: SalesReadinessSlaHours; business_hours?: string; channels?: string[]; is_default?: boolean; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.sla.find((x) => x.plan === params.plan);
    if (!row) return problem(404, 'not_found', 'Unknown SLA plan');
    if (b.response_hours) row.response_hours = b.response_hours;
    if (b.resolution_hours) row.resolution_hours = b.resolution_hours;
    if (b.business_hours) row.business_hours = b.business_hours;
    if (b.channels) row.channels = b.channels;
    if (b.is_default) s.sla_default = row.plan;
    return HttpResponse.json(row);
  }),
  http.get(`${B}/sales-readiness/support/cases`, () => { const g = guard(); if (g) return g; return HttpResponse.json([...SR().cases].reverse()); }),
  http.post(`${B}/sales-readiness/support/cases`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ title?: string; severity?: string; description?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if ((b.title ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A title of at least 3 characters is required');
    const s = SR();
    const now = new Date();
    const plan = s.sla.find((x) => x.plan === s.sla_default) ?? s.sla[0];
    const row: SalesReadinessCaseRow = { id: crypto.randomUUID(), title: b.title ?? '', severity: (b.severity ?? 'medium') as SalesReadinessCaseRow['severity'], status: 'open', description: b.description ?? null, response_due_at: new Date(now.getTime() + plan.response_hours[b.severity as keyof SalesReadinessSlaHours ?? 'medium'] * 3600000).toISOString(), resolution_due_at: new Date(now.getTime() + plan.resolution_hours[b.severity as keyof SalesReadinessSlaHours ?? 'medium'] * 3600000).toISOString(), opened_at: now.toISOString(), opened_by: null, resolved_at: null, breached: false };
    s.cases.push(row);
    return HttpResponse.json(row);
  }),
  http.patch(`${B}/sales-readiness/support/cases/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ status?: string; note?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.cases.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'Case not found');
    const next = (b.status ?? row.status) as SalesReadinessCaseRow['status'];
    const allowed: Record<string, string[]> = { open: ['in_progress', 'waiting', 'closed'], in_progress: ['waiting', 'resolved', 'closed'], waiting: ['in_progress', 'resolved', 'closed'], resolved: ['closed', 'in_progress'], closed: [] };
    if (next !== row.status && !allowed[row.status].includes(next)) return problem(422, 'validation_failed', `Cannot move a case from ${row.status} to ${next}`);
    row.status = next;
    if (next === 'resolved' && !row.resolved_at) { row.resolved_at = new Date().toISOString(); row.breached = new Date(row.resolved_at) > new Date(row.resolution_due_at); }
    return HttpResponse.json(row);
  }),

  http.get(`${B}/sales-readiness/entitlements/settings`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { entSettings?: Record<string, unknown>; entVersion?: number };
    s.entSettings ??= { enabled: false, enforce_seats: false, enforce_modules: false, grace_days: 30, offline_activation: true,
      diagnostics_include: ['version', 'license', 'settings_keys', 'open_cases', 'recent_errors'], vendor_name: '',
      vendor_support_email: '', vendor_support_phone: '', support_contract_ref: '', support_contract_expires_at: null,
      package_signing_key_fingerprint: '', notify_license_expiry: false, notify_support_contract_expiry: false, notify_package: false };
    return HttpResponse.json({ settings: s.entSettings, version: s.entVersion ?? 1 }); }),
  http.put(`${B}/sales-readiness/entitlements/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ settings?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { entSettings?: Record<string, unknown>; entVersion?: number };
    s.entSettings = b.settings ?? {}; s.entVersion = (s.entVersion ?? 1) + 1;
    return HttpResponse.json({ settings: s.entSettings, version: s.entVersion }); }),
  http.get(`${B}/sales-readiness/entitlements`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { entSettings?: { enabled?: boolean }; entRecords?: Record<string, unknown[]> };
    if (!s.entSettings?.enabled) return problem(404, 'not_found', 'Not found');
    const rec = s.entRecords ?? {};
    return HttpResponse.json({ settings: s.entSettings, edition: null, seat_limit: null, seats_used: 1,
      seats_remaining: null, seat_limit_exceeded: false, modules: [], activation_mode: 'offline',
      expires_at: null, grace_days: 30, in_grace: false, support_contracts: rec.support_contract ?? [],
      diagnostics_packages: rec.diagnostics_package ?? [], offline_packages: rec.offline_package ?? [] }); }),
  http.post(`${B}/sales-readiness/entitlements/:kind`, async ({ request, params }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ record?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { entRecords?: Record<string, unknown[]> };
    s.entRecords ??= {}; (s.entRecords[String(params.kind)] ??= []).push(b.record ?? {});
    return HttpResponse.json({ id: '00000000-0000-4000-8000-000000000992', version: 1 }); }),
  http.get(`${B}/sales-readiness/entitlements/module/:module`, ({ params }) => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { protLicense?: Record<string, unknown>; protSettings?: Record<string, unknown> };
    const module = String(params.module);
    const modules = Array.isArray(s.protLicense?.modules) ? (s.protLicense.modules as string[]) : [];
    const signed = s.protLicense?.signed === true;
    const licensed = !signed || modules.length === 0 || modules.includes(module);
    const enforce = s.protSettings?.enforce_modules !== false;
    return HttpResponse.json({ module, licensed, enforce_modules: enforce,
      allowed: licensed || !enforce, reason: licensed ? null : 'module_not_licensed',
      license_status: s.protLicense?.status ?? 'not_activated', signed }); }),
  http.get(`${B}/sales-readiness/update-trust/settings`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { trustSettings?: Record<string, unknown>; trustVersion?: number };
    s.trustSettings ??= { require_signed_updates: true, trusted_key_fingerprint: '',
      allow_downgrade: false, notify_on_reject: true, key_rotation_note: '' };
    return HttpResponse.json({ settings: s.trustSettings, version: s.trustVersion ?? 1 }); }),
  http.put(`${B}/sales-readiness/update-trust/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ settings?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { trustSettings?: Record<string, unknown>; trustVersion?: number };
    s.trustSettings = b.settings ?? {}; s.trustVersion = (s.trustVersion ?? 1) + 1;
    return HttpResponse.json({ settings: s.trustSettings, version: s.trustVersion }); }),

  http.get(`${B}/sales-readiness/protection`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { protSettings?: Record<string, unknown>; protEvents?: Record<string, unknown>[]; protLicense?: Record<string, unknown> };
    s.protSettings ??= { enabled: true, require_signed_license: true, enforce_seats: true, enforce_modules: true,
      enforce_expiry: true, warn_days: 30, notify_on_reject: true, notify_on_gate: true, notify_on_import: true,
      notify_license_expiry: true, integrity_status: 'unknown', integrity_detail: '', integrity_checked_at: null };
    return HttpResponse.json({ settings: s.protSettings, installed_version: '0.15.9965', installed_at: '2026-12-11T00:00:00.000Z',
      update_trust: { require_signed_updates: true, trusted_key_fingerprint: '', allow_downgrade: false, notify_on_reject: true, key_rotation_note: '' },
      vendor_key_installed: false, vendor_key_fingerprint: null,
      license: s.protLicense ?? { status: 'not_activated', signed: false, license_id: null, issued_to: null, edition: null,
        seat_limit: null, seats_used: 1, seats_remaining: null, modules: [], expires_at: null, grace_days: 30,
        grace_ends_at: null, verified_at: null, signing_key_fingerprint: null, signature_fingerprint_prefix: null, warnings: [] },
      integrity: { status: String(s.protSettings.integrity_status ?? 'unknown'), detail: String(s.protSettings.integrity_detail ?? ''),
        checked_at: null, source: 'settings' },
      events: s.protEvents ?? [] }); }),
  http.get(`${B}/sales-readiness/protection/settings`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { protSettings?: Record<string, unknown>; protVersion?: number };
    s.protSettings ??= { enabled: true, require_signed_license: true, enforce_seats: true, enforce_modules: true,
      enforce_expiry: true, warn_days: 30, notify_on_reject: true, notify_on_gate: true, notify_on_import: true,
      notify_license_expiry: true, integrity_status: 'unknown', integrity_detail: '', integrity_checked_at: null };
    return HttpResponse.json({ settings: s.protSettings, version: s.protVersion ?? 1 }); }),
  http.put(`${B}/sales-readiness/protection/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ settings?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { protSettings?: Record<string, unknown>; protVersion?: number; protEvents?: Record<string, unknown>[] };
    s.protSettings = b.settings ?? {}; s.protVersion = (s.protVersion ?? 1) + 1;
    (s.protEvents ??= []).unshift({ id: `prot-${s.protVersion}`, kind: 'settings_changed', detail: 'Protection settings changed',
      fingerprint_prefix: null, actor_id: null, created_at: new Date().toISOString() });
    return HttpResponse.json({ settings: s.protSettings, version: s.protVersion }); }),
  http.post(`${B}/sales-readiness/license/import-signed`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ document?: { payload?: Record<string, unknown>; signature?: string }; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { protEvents?: Record<string, unknown>[]; protLicense?: Record<string, unknown> };
    if (!b.document?.payload || !b.document?.signature) {
      (s.protEvents ??= []).unshift({ id: `prot-rej-${Date.now()}`, kind: 'license_rejected',
        detail: 'Unsigned licenses are refused', fingerprint_prefix: null, actor_id: null, created_at: new Date().toISOString() });
      return problem(422, 'validation_failed', 'Unsigned licenses are refused');
    }
    const pl = b.document.payload;
    s.protLicense = { status: 'active', signed: true, license_id: pl.license_id ?? null, issued_to: pl.issued_to ?? null,
      edition: pl.edition ?? null, seat_limit: pl.seat_limit ?? null, seats_used: 1,
      seats_remaining: typeof pl.seat_limit === 'number' ? Math.max(pl.seat_limit - 1, 0) : null,
      modules: pl.modules ?? [], expires_at: pl.expires_at ?? null, grace_days: pl.grace_days ?? 30,
      grace_ends_at: null, verified_at: new Date().toISOString(), signing_key_fingerprint: null,
      signature_fingerprint_prefix: null, warnings: [] };
    (s.protEvents ??= []).unshift({ id: `prot-imp-${Date.now()}`, kind: 'license_imported',
      detail: `Signed license ${String(pl.license_id ?? '')} imported`, fingerprint_prefix: null, actor_id: null,
      created_at: new Date().toISOString() });
    return HttpResponse.json({ license: s.protLicense, already_imported: false }); }),
  // ------------------------------------------------------------------ PMO bundle J-2 (contracts 0.15.9670-0.15.9677): the path and automation
  http.get(`${B}/settings/pmo-path`, () => { const g = needAdmin(); if (g) return g; const j = PP().settings; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/pmo-path`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const s = PP().settings; const p = ver(request, s.version); if (p) return p;
    const merge = (base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => {
      const out = { ...base };
      for (const [k, v] of Object.entries(patch)) {
        if (v !== null && typeof v === 'object' && !Array.isArray(v) && base[k] !== null && typeof base[k] === 'object' && !Array.isArray(base[k])) out[k] = merge(base[k] as Record<string, unknown>, v as Record<string, unknown>);
        else out[k] = v;
      }
      return out;
    };
    const { reason, ...patch } = b;
    void reason;
    const next = merge(s as unknown as Record<string, unknown>, patch) as unknown as typeof s;
    next.version = s.version + 1;
    (PP() as { settings: typeof s }).settings = next;
    return HttpResponse.json({ settings: next, version: next.version }, tag(next.version));
  }),
  http.get(`${B}/pmo/path/metrics`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PP().metrics); }),
  // ISDP-01 rollout plan (9799): off by default in the mock, like the real settings document.
  http.get(`${B}/settings/rollout-plan`, () => { const g = guard(); if (g) return g;
    return HttpResponse.json({ settings: { enabled: false,
      import: { max_lines: 5000, require_source_hash: true, allow_unmatched_sites: false, duplicate_policy: 'reject' },
      generation: { create_task_instances: true, create_wbs_nodes: true, require_wbs_enabled: true,
        update_planned_dates: true, never_touch_done: true, hide_removed_lines: false },
      approval: { require_approval: true, separation_of_duties: true, ai_draft_requires_human: true },
      notifications: { notify_on_preview: true, notify_on_approved: true, notify_on_applied: true,
        notify_project_members: true, notify_system_admins: true },
      ai: { enabled: false, draft_only: true }, dashboard: { show_in_pmo: true },
      retention: { keep_versions: 20 } }, version: 1, updated_at: null }, tag(1)); }),
  http.put(`${B}/settings/rollout-plan`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const { reason, ...patch } = b; void reason;
    return HttpResponse.json({ settings: patch, version: 2 }, tag(2));
  }),
  http.get(`${B}/pmo/rollout-plans`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.get(`${B}/pmo/rollout-plans/metrics`, () => { const g = guard(); if (g) return g;
    return HttpResponse.json({ plans_by_status: {}, lines: 0, generated_tasks: 0, generated_wbs_nodes: 0, error_lines: 0 }); }),
  http.get(`${B}/pmo/ticks`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppTicks()); }),
  http.get(`${B}/pmo/portfolio-reviews`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ reviews: PP().reviews }); }),
  http.post(`${B}/pmo/portfolio-reviews/:id/decide`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const body = await request.json() as { outcome: string; rationale: string; conditions?: string | null };
    const r = PP().reviews.find((x) => x.id === params.id);
    if (!r) return HttpResponse.json({ error: "not_found" }, { status: 404 });
    if (r.status === "decided") return HttpResponse.json({ error: "already_decided" }, { status: 422 });
    r.status = "decided"; r.outcome = body.outcome; r.rationale = body.rationale;
    r.conditions = body.conditions ?? null; r.decided_at = new Date().toISOString();
    return HttpResponse.json(r);
  }),
  http.post(`${B}/pmo/ticks/run-all`, async () => {
    const g = needAdmin(); if (g) return g;
    const ran = PP().ticks.filter((t) => t.enabled);
    for (const t of ran) { t.last_run_at = new Date().toISOString(); t.last_result = { ran: 1 }; }
    return HttpResponse.json({ date: TODAY, ran: ran.length, done: ran.length, skipped: 0, errors: 0, ticks: ran.map((t) => ({ tick: t.code, status: 'done', result: { ran: 1 } })) });
  }),
  http.post(`${B}/pmo/ticks/:code/run`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const t = PP().ticks.find((x) => x.code === params.code);
    if (!t) return problem(422, 'validation_failed', 'Unknown tick');
    if (!t.enabled) return HttpResponse.json({ tick: t.code, status: 'skipped', reason: 'tick_disabled' });
    t.last_run_at = new Date().toISOString(); t.last_result = { ran: 1 };
    return HttpResponse.json({ tick: t.code, status: 'done', result: { ran: 1 } });
  }),
  http.post(`${B}/pmo/ticks/:code/enable`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; enabled?: boolean }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const t = PP().ticks.find((x) => x.code === params.code);
    if (!t) return problem(422, 'validation_failed', 'Unknown tick');
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'required' });
    t.enabled = b.enabled;
    return HttpResponse.json({ code: t.code, enabled: t.enabled });
  }),
  http.get(`${B}/pmo/automation/kinds`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppKinds()); }),
  http.get(`${B}/pmo/automation/flows`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppFlows()); }),
  http.post(`${B}/pmo/automation/flows`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; kind?: string; code?: string; name_en?: string; name_ar?: string; actions?: Record<string, unknown>[] }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.kind !== 'gate_decided' && b.kind !== 'demand_accepted') return fields({ path: '/kind', code: 'invalid' });
    if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(b.code ?? '')) return fields({ path: '/code', code: 'invalid' });
    if (PP().flows.some((f) => f.code === b.code)) return problem(409, 'duplicate', 'A flow with this code exists.');
    if (!Array.isArray(b.actions) || b.actions.length < 1 || b.actions.length > 10) return fields({ path: '/actions', code: 'invalid' });
    const row: PmoPathFlowRow = { id: crypto.randomUUID(), code: b.code!, name_en: b.name_en ?? '', name_ar: b.name_ar ?? '', kind: b.kind, trigger: { kind: 'pmo_event', event: b.kind }, actions: b.actions, enabled: false, version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    PP().flows.push(row);
    PP().metrics.automation_flows = PP().flows.length;
    return HttpResponse.json(row, { status: 201 });
  }),
  http.post(`${B}/pmo/automation/flows/:id/enable`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; enabled?: boolean }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const f = PP().flows.find((x) => x.id === params.id);
    if (!f) return problem(404, 'not_found', 'No such flow.');
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'required' });
    f.enabled = b.enabled; f.version += 1; f.updated_at = new Date().toISOString();
    PP().metrics.automation_flows_enabled = PP().flows.filter((x) => x.enabled).length;
    return HttpResponse.json({ id: f.id, code: f.code, enabled: f.enabled, version: f.version });
  }),
  http.post(`${B}/pmo/automation/emit`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; subject?: Record<string, unknown> }>(request);
    if (b.kind !== 'gate_decided' && b.kind !== 'demand_accepted') return fields({ path: '/kind', code: 'invalid' });
    const enabled = PP().flows.filter((f) => f.enabled && f.kind === b.kind);
    const fired = enabled.length > 0 ? enabled.length : 0;
    PP().metrics.automation_fires += fired;
    return HttpResponse.json({ kind: b.kind, flows: enabled.length, fired, notified: fired, errors: [] });
  }),
  http.get(`${B}/pmo/governance/types`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppGovernance()); }),
  http.get(`${B}/pmo/approval-areas`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppAreas()); }),
  http.get(`${B}/pmo/settlements`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settlements: PP().settlements }); }),
  http.post(`${B}/pmo/settlements/:id/settle`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; amount?: number; currency?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const s = PP().settlements.find((x) => x.id === params.id);
    if (!s) return problem(404, 'not_found', 'No such settlement.');
    if (s.status !== 'pending') return fields({ path: '/status', code: 'invalid' });
    if (typeof b.amount !== 'number' || b.amount <= 0) return fields({ path: '/amount', code: 'invalid' });
    if (!/^[A-Z]{3}$/.test(b.currency ?? '')) return fields({ path: '/currency', code: 'invalid' });
    s.status = 'settled'; s.amount = b.amount; s.currency = b.currency!; s.settled_at = new Date().toISOString(); s.version += 1;
    PP().metrics.settlements_by_status = { ...PP().metrics.settlements_by_status, pending: (PP().metrics.settlements_by_status.pending ?? 1) - 1, settled: (PP().metrics.settlements_by_status.settled ?? 0) + 1 };
    return HttpResponse.json({ id: s.id, allocation_id: s.allocation_id, status: 'settled', amount: s.amount, currency: s.currency });
  }),
  http.get(`${B}/pmo/gate-due`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ dues: PP().dues, late_threshold_days: PP().settings.gates.late_threshold_days }); }),
  http.get(`${B}/pmo/reconciliation-runs`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ runs: PP().recRuns }); }),
  // ------------------------------------------------------------------ PMO features (bundle J-4, contracts 0.15.9690-0.15.9699)
  http.get(`${B}/settings/pmo-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PF().settings); }),
  http.put(`${B}/settings/pmo-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; version?: number; programmes?: object; dependencies?: object; change_control?: object; monte_carlo?: object; optimization?: object; capacity?: object; ai?: object; stakeholders?: object; audit?: object; roadmap?: object; lessons?: object; benefits?: object; comments?: object; documents?: object; portal?: object }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PF();
    if (typeof b.version === 'number' && b.version !== s.settings.version) return problem(412, 'precondition_failed', 'The settings changed since you loaded them');
    for (const sec of ['programmes', 'dependencies', 'change_control', 'monte_carlo', 'optimization', 'capacity', 'ai', 'stakeholders', 'audit', 'roadmap', 'lessons', 'benefits', 'comments', 'documents', 'portal'] as const) {
      if (b[sec]) (s.settings as unknown as Record<string, object>)[sec] = { ...(s.settings as unknown as Record<string, object>)[sec], ...(b[sec] as object) };
    }
    s.settings.version += 1;
    s.settings.updated_at = new Date().toISOString();
    return HttpResponse.json(s.settings);
  }),
  http.get(`${B}/pmo-features/governance/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false, currency: 'USD', discount_rate_pct: 8, hurdle_rate_pct: 10, require_red_narrative: true, red_narrative_min_chars: 80, tolerance_defaults: { cost_pct: 10, schedule_days: 10, scope_pct: 5, benefit_pct: 10, risk_exposure_pct: 15 }, escalation_roles: ['sponsor', 'programme_manager', 'pmo_lead'] }, version: 1, updated_at: null }); }),
  http.put(`${B}/pmo-features/governance/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ settings?: object; reason?: string; version?: number }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ settings: b.settings, version: (b.version ?? 1) + 1, updated_at: new Date().toISOString() }); }),
  http.get(`${B}/pmo-features/plc-change/settings`, () => { const g = guard(); if (g) return g; const cc = PF().settings.change_control; return HttpResponse.json({ items: ['PLC-072', 'PLC-073'], settings: { plc_change_enabled: cc.plc_change_enabled, plc_kill_switch: cc.plc_kill_switch, plc_require_all_impacts: true, plc_new_baseline_on_approval: true, plc_retain_previous_baseline: true, plc_requester_cannot_approve: true, plc_mandatory_gate_feasibility: true, plc_feasibility_evidence_required: true, plc_updated_rationale_required: true, plc_stop_blocks_gate: true } }); }),
  http.post(`${B}/pmo-features/plc-change/assess`, async ({ request }) => { const g = guard(); if (g) return g; const cc = PF().settings.change_control; if (!cc.plc_change_enabled || cc.plc_kill_switch) return problem(422, 'validation_failed', 'PLC change/feasibility assessment is disabled in the stored settings (PLC-072/073)'); const b = await body<{ approved?: boolean; current_baseline_version?: number; gate_mandatory?: boolean; review?: { verdict?: string } | null }>(request); if (b.gate_mandatory && !b.review) return problem(422, 'validation_failed', 'feasibility is re-reviewed at every mandatory gate before it proceeds (PLC-073)'); return HttpResponse.json({ items: ['PLC-072', 'PLC-073'], changeAssessed: true, newBaselineVersion: b.approved ? (b.current_baseline_version ?? 1) + 1 : null, previousBaselineVersion: b.current_baseline_version ?? 1, feasibilityVerdict: b.review?.verdict ?? null, gateMayProceed: b.review?.verdict !== 'stop', writes: false }); }),
  http.get(`${B}/pmo-features/refs`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ dependencies: PF().refs }); }),
  http.get(`${B}/pmo-features/programmes`, () => { const g = guard(); if (g) return g; const s = PF(); return HttpResponse.json({ programmes: s.programmes, total: s.programmes.length }); }),
  http.post(`${B}/pmo-features/programmes`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ portfolio_id?: string; code?: string; name_en?: string; name_ar?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if (!b.portfolio_id || !(b.code ?? '').trim() || !(b.name_en ?? '').trim()) return problem(422, 'validation_failed', 'Portfolio, code and name are required');
    const s = PF();
    const row = { id: crypto.randomUUID(), portfolio_id: b.portfolio_id, code: (b.code ?? '').trim(), name_en: (b.name_en ?? '').trim(), name_ar: b.name_ar ?? null, status: 'draft', project_count: 0, created_at: new Date().toISOString() };
    s.programmes.push(row);
    return HttpResponse.json(row, { status: 201 });
  }),

];

import { SEC_LOG } from './settingsData';
const SEC_LOG_LEN = () => SEC_LOG.length;
const LINK_TRIGGERS: { id: string; register_key: string; field_code: string; source_field: string; target_field: string; enabled: boolean; rev: number }[] = [];
const LINK_PROPOSALS: { id: string; status: 'open' | 'applied' | 'dismissed'; target_register: string; target_record: string; target_version: number; target_code: string | null; target_field: string; before: string | null; after: string; created_at: string; closed_at: string | null; new_record: string | null }[] = [
  { id: '00000000-0000-4000-8000-00000000b001', status: 'open', target_register: 'procurement', target_record: '00000000-0000-4000-8000-00000000a001', target_version: 1, target_code: 'PO-001', target_field: 'delivery_date', before: '2031-01-01', after: '2031-02-01', created_at: '2031-01-15T08:00:00Z', closed_at: null, new_record: null },
  { id: '00000000-0000-4000-8000-00000000b002', status: 'open', target_register: 'procurement', target_record: '00000000-0000-4000-8000-00000000a002', target_version: 1, target_code: 'PO-002', target_field: 'delivery_date', before: null, after: '2031-03-01', created_at: '2031-01-15T08:00:00Z', closed_at: null, new_record: null },
];
const byIdSafe = (e: string) => { try { return byId(e); } catch { return null; } };
function SEC_FILTER({ ev, q, from, to, out }: { ev: string[]; q: string; from: string | null; to: string | null; out: string | null }): SecurityLogEntry[] {
  return SEC_LOG.filter((e) => (!ev.length || ev.includes(e.event)) && (!out || e.outcome === out) && (!from || e.at >= from) && (!to || e.at <= to)
    && (!q || `${e.user?.display_name ?? ''} ${e.user?.employee_id ?? ''} ${e.identifier_masked ?? ''} ${e.request_id ?? ''}`.toLowerCase().includes(q)));
}

// Client Setup migration/import + commercial checklist handlers (contract 0.15.10870), folded into the
// settings handlers file: the mocks file count only shrinks (C4-20261215-13). State is in memory.
export const clientSetupHandlers = (() => {
// MSW handlers for Client Setup (contract 0.15.10870, migration 10870): migration / import and the commercial
// checklist. Synthetic data only; both features start off, as on the server. State is kept in memory, so a test
// that enables a feature sees it enabled until the page is reloaded.

const B = `${API_BASE}/settings/client-setup`;
const isAdmin = () => viewer()?.key === 'pm';
const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const now = () => new Date().toISOString();
const bad = (path: string, code: string, title = 'Validation failed') => problem(422, 'validation_failed', title, { errors: [{ path, code }] });
const noReason = (b: { reason?: string }) => ((b.reason ?? '').trim().length < 3 ? bad('/reason', 'required', 'A reason is required') : null);
const body = async <T,>(request: Request): Promise<T> => (await request.json().catch(() => ({}))) as T;
const stale = (request: Request, version: number) => {
  const h = request.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === version ? null : problem(412, 'precondition_failed', 'The setting changed; reload and retry');
};

// ---------------------------------------------------------------- migration / import
const importSettings = {
  enabled: false, allowed_entities: ['sites', 'users', 'companies', 'document_types'], max_rows: 5000, max_file_mb: 10,
  duplicate_policy: 'skip', allow_update_existing: false, require_reason: true, allow_undo: true,
  default_region_code: null as string | null, notify_on_complete: false, version: 1,
  updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null,
};
const importView = () => ({ ...importSettings, can_edit: isAdmin() });
const FIELDS: Record<string, { natural_key: string; fields: { code: string; required: boolean; type: string }[] }> = {
  sites: { natural_key: 'site_code', fields: [['site_code', 1, 'text'], ['name', 1, 'text'], ['name_ar', 0, 'text'], ['region_code', 0, 'text'], ['address', 0, 'text'], ['latitude', 0, 'number'], ['longitude', 0, 'number'], ['site_type', 0, 'text'], ['project_phase', 0, 'text'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  users: { natural_key: 'email', fields: [['email', 1, 'text'], ['display_name', 1, 'text'], ['phone', 0, 'text'], ['locale', 0, 'text'], ['employee_id', 0, 'text']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  companies: { natural_key: 'name', fields: [['name', 1, 'text'], ['type', 0, 'text'], ['company_type', 0, 'text'], ['contract_ref', 0, 'text'], ['contract_start', 0, 'date'], ['contract_end', 0, 'date'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  document_types: { natural_key: 'code', fields: [['code', 1, 'text'], ['name_en', 1, 'text'], ['name_ar', 0, 'text'], ['kind', 0, 'text'], ['is_mandatory', 0, 'boolean'], ['has_expiry', 0, 'boolean'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
};
interface MockRow { row_no: number; source_key: string | null; action: string; status: string; errors: string[]; mapped: Record<string, unknown>; target_id: string | null }
interface MockRun {
  id: string; entity: string; source_name: string; file_name: string; format: string; status: string;
  mapping: Record<string, string>; counts: { total: number; create: number; update: number; skip: number; error: number };
  rows: MockRow[]; row_total: number; version: number; created_at: string; created_by: null;
}
const runs: MockRun[] = [];
let runSeq = 0;
const runSummary = (r: MockRun) => ({ ...r, rows: undefined });

function parseRows(format: string, text: string): Record<string, string>[] {
  if (format === 'json') {
    const parsed: unknown = JSON.parse(text || '[]');
    const list = Array.isArray(parsed) ? parsed : ((parsed as { rows?: unknown[] }).rows ?? []);
    return list.map((x) => Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])));
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const split = (l: string) => l.split(format === 'tsv' ? '\t' : ',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i] ?? `col_${i}`, v])));
}

// ---------------------------------------------------------------- commercial checklist
const checklistSettings = {
  enabled: false, require_owner: false, require_evidence: false, notify_overdue: false, overdue_grace_days: 0,
  allow_custom_steps: true, version: 1, updated_at: null as string | null,
  updated_by: null as { id: string; display_name: string } | null,
};
const checklistView = () => ({ ...checklistSettings, can_edit: isAdmin() });
const DEFAULT_STEPS: [string, string, string][] = [
  ['installation', 'Installation', 'التركيب'], ['branding', 'Branding', 'الهوية البصرية'], ['trial', 'Trial', 'الفترة التجريبية'],
  ['users', 'Users', 'المستخدمون'], ['permissions', 'Permissions', 'الصلاحيات'], ['data_import', 'Data import', 'استيراد البيانات'],
  ['documents', 'Documents', 'المستندات'], ['training', 'Training', 'التدريب'], ['go_live', 'Go-live', 'بدء التشغيل'],
];
interface MockItem {
  id: string; step_key: string; title_en: string; title_ar: string; description_en: string | null; description_ar: string | null;
  sort_order: number; status: string; owner_id: string | null; owner_name: string | null; due_date: string | null;
  completed_at: string | null; completed_by: null; evidence_link: string | null; notes: string | null;
  verify: { state: string; detail: string | null }; version: number; updated_at: string;
}
let itemSeq = 0;
const seedItem = ([step_key, title_en, title_ar]: [string, string, string], sort_order: number): MockItem => ({
  id: `00000000-0000-4000-8000-${String(++itemSeq).padStart(12, '0')}`, step_key, title_en, title_ar,
  description_en: null, description_ar: null, sort_order, status: 'pending', owner_id: null, owner_name: null,
  due_date: null, completed_at: null, completed_by: null, evidence_link: null, notes: null,
  verify: { state: step_key === 'training' || step_key === 'go_live' ? 'manual' : 'not_verified', detail: null },
  version: 1, updated_at: now(),
});
const items: MockItem[] = DEFAULT_STEPS.map((s, i) => seedItem(s, (i + 1) * 10));
const checklistBody = () => {
  const total = items.length;
  const done = items.filter((i) => i.status === 'done' || i.status === 'not_applicable').length;
  return {
    items: [...items].sort((a, b) => a.sort_order - b.sort_order),
    summary: {
      total, done, blocked: items.filter((i) => i.status === 'blocked').length,
      overdue: items.filter((i) => i.due_date && i.due_date < now().slice(0, 10) && i.status !== 'done' && i.status !== 'not_applicable').length,
      percent: total ? Math.round((done / total) * 100) : 0,
    },
  };
};

const handlers = [
  // ---- migration / import settings and catalogue
  http.get(`${B}/migration-import`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(importView(), tag(importSettings.version)); }),
  http.put(`${B}/migration-import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = stale(request, importSettings.version); if (p) return p;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    Object.assign(importSettings, {
      enabled: !!b.enabled, allowed_entities: b.allowed_entities ?? importSettings.allowed_entities,
      max_rows: Number(b.max_rows ?? importSettings.max_rows), max_file_mb: Number(b.max_file_mb ?? importSettings.max_file_mb),
      duplicate_policy: b.duplicate_policy ?? importSettings.duplicate_policy,
      allow_update_existing: !!b.allow_update_existing, require_reason: !!b.require_reason, allow_undo: !!b.allow_undo,
      default_region_code: (b.default_region_code as string | null) ?? null, notify_on_complete: !!b.notify_on_complete,
      version: importSettings.version + 1, updated_at: now(),
    });
    return HttpResponse.json(importView(), tag(importSettings.version));
  }),
  http.get(`${B}/migration-import/entities`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: Object.entries(FIELDS).map(([entity, d]) => ({ entity, ...d })) });
  }),
  // ---- import runs: preview, list, read, apply, undo, report
  http.post(`${B}/migration-import/runs`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ entity: string; source_name: string; file_name: string; format: string; content_text?: string; mapping: Record<string, string>; reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    if (!importSettings.enabled) return problem(422, 'feature_disabled', 'Migration / import is off');
    if (!importSettings.allowed_entities.includes(b.entity)) return problem(403, 'action_forbidden', 'This data type is not allowed');
    const def = FIELDS[b.entity];
    if (!def) return bad('/entity', 'invalid');
    const source = b.format === 'xlsx' ? [] : parseRows(b.format, b.content_text ?? '');
    const rows: MockRow[] = source.map((src, i) => {
      const mapped = Object.fromEntries(Object.entries(b.mapping ?? {}).map(([target, col]) => [target, src[col] ?? '']));
      const errors = def.fields.filter((f) => f.required && !String(mapped[f.code] ?? '').trim()).map((f) => `${f.code} is required`);
      return {
        row_no: i + 1, source_key: String(mapped[def.natural_key] ?? '') || null,
        action: errors.length ? 'error' : 'create', status: errors.length ? 'error' : 'pending',
        errors, mapped, target_id: null,
      };
    });
    const counts = { total: rows.length, create: rows.filter((x) => x.action === 'create').length, update: 0, skip: 0, error: rows.filter((x) => x.action === 'error').length };
    const run: MockRun = {
      id: `00000000-0000-4000-8000-${String(++runSeq).padStart(12, '0')}`, entity: b.entity, source_name: b.source_name,
      file_name: b.file_name, format: b.format, status: 'previewed', mapping: b.mapping ?? {}, counts, rows,
      row_total: rows.length, version: 1, created_at: now(), created_by: null,
    };
    runs.unshift(run);
    return HttpResponse.json(run, { status: 201, ...tag(run.version) });
  }),
  http.get(`${B}/migration-import/runs`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const limit = Number(q.get('limit') ?? 20), offset = Number(q.get('offset') ?? 0);
    return HttpResponse.json({ items: runs.slice(offset, offset + limit).map(runSummary), total: runs.length });
  }),
  http.get(`${B}/migration-import/runs/:id/report.csv`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const csv = ['row_no,source_key,action,status,errors,target_id',
      ...run.rows.map((r) => [r.row_no, r.source_key ?? '', r.action, r.status, r.errors.join('; '), r.target_id ?? ''].join(','))].join('\n');
    return new HttpResponse(csv, { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="import-report-${run.id}.csv"` } });
  }),
  http.get(`${B}/migration-import/runs/:id`, ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const q = new URL(request.url).searchParams;
    const status = q.get('row_status');
    const rows = run.rows.filter((r) => !status || r.status === status)
      .slice(Number(q.get('rows_offset') ?? 0), Number(q.get('rows_offset') ?? 0) + Number(q.get('rows_limit') ?? 200));
    return HttpResponse.json({ ...run, rows }, tag(run.version));
  }),
  http.post(`${B}/migration-import/runs/:id/apply`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const p = stale(request, run.version); if (p) return p;
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    if (run.status !== 'previewed') return problem(409, 'invalid_transition', 'Only a previewed run can be applied');
    run.rows.forEach((row) => { if (row.status === 'pending') { row.status = 'applied'; row.target_id = `mock-${run.id.slice(-4)}-${row.row_no}`; } });
    run.status = 'applied'; run.version += 1;
    return HttpResponse.json(run, tag(run.version));
  }),
  http.post(`${B}/migration-import/runs/:id/undo`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    if (!importSettings.allow_undo) return problem(422, 'feature_disabled', 'Undo is off');
    if (run.status !== 'applied') return problem(409, 'invalid_transition', 'Only an applied run can be undone');
    run.rows.forEach((row) => { if (row.status === 'applied') row.status = 'undone'; });
    run.status = 'undone'; run.version += 1;
    return HttpResponse.json(run, tag(run.version));
  }),
  // ---- commercial checklist settings and steps
  http.get(`${B}/commercial-checklist`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(checklistView(), tag(checklistSettings.version)); }),
  http.put(`${B}/commercial-checklist`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = stale(request, checklistSettings.version); if (p) return p;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    Object.assign(checklistSettings, {
      enabled: !!b.enabled, require_owner: !!b.require_owner, require_evidence: !!b.require_evidence,
      notify_overdue: !!b.notify_overdue, overdue_grace_days: Number(b.overdue_grace_days ?? 0),
      allow_custom_steps: !!b.allow_custom_steps, version: checklistSettings.version + 1, updated_at: now(),
    });
    return HttpResponse.json(checklistView(), tag(checklistSettings.version));
  }),
  http.get(`${B}/commercial-checklist/items`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(checklistBody()); }),
  http.post(`${B}/commercial-checklist/items`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ step_key: string; title_en: string; title_ar: string; description_en?: string | null; description_ar?: string | null; sort_order?: number; reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    if (!checklistSettings.allow_custom_steps) return problem(422, 'feature_disabled', 'Custom steps are off');
    if (items.some((i) => i.step_key === b.step_key)) return bad('/step_key', 'duplicate', 'A step with this code already exists');
    const item = seedItem([b.step_key, b.title_en, b.title_ar], b.sort_order ?? (items.length + 1) * 10);
    item.description_en = b.description_en ?? null; item.description_ar = b.description_ar ?? null;
    item.verify = { state: 'manual', detail: null };
    items.push(item);
    return HttpResponse.json(item, { status: 201 });
  }),
  http.patch(`${B}/commercial-checklist/items/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const item = items.find((i) => i.id === params.id);
    if (!item) return problem(404, 'not_found', 'Step not found');
    const b = await body<{ status?: string; owner_id?: string | null; due_date?: string | null; evidence_link?: string | null; notes?: string | null; reason?: string; version?: number }>(request);
    const r = noReason(b); if (r) return r;
    if (b.version !== undefined && b.version !== item.version) return problem(412, 'precondition_failed', 'The step changed; reload and retry');
    if (b.status === 'done' && checklistSettings.require_evidence && !(b.evidence_link ?? item.evidence_link)) return bad('/evidence_link', 'required', 'Evidence is required');
    if (checklistSettings.require_owner && !(b.owner_id ?? item.owner_id)) return bad('/owner_id', 'required', 'An owner is required');
    Object.assign(item, {
      status: b.status ?? item.status, owner_id: b.owner_id === undefined ? item.owner_id : b.owner_id,
      due_date: b.due_date === undefined ? item.due_date : b.due_date,
      evidence_link: b.evidence_link === undefined ? item.evidence_link : b.evidence_link,
      notes: b.notes === undefined ? item.notes : b.notes, version: item.version + 1, updated_at: now(),
      completed_at: b.status === 'done' ? now() : b.status ? null : item.completed_at,
    });
    return HttpResponse.json(item);
  }),
  http.post(`${B}/commercial-checklist/reset`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    DEFAULT_STEPS.forEach((s, i) => { if (!items.some((x) => x.step_key === s[0])) items.push(seedItem(s, (i + 1) * 10)); });
    return HttpResponse.json(checklistBody());
  }),
];
  return handlers;
})();

// ISDP-08 GIS mocks (consolidated here: mocks file-count ratchet).


/** ISDP-08 (migration 12308): GIS network layer mocks — one project, one network, no sites yet. */
const overview = {
  settings: { gis_enabled: true, gis_provider: 'osm', gis_geofence_radius_m: 500 },
  projects: [{ id: null, code: 'program', name_en: 'Program', name_ar: null, status: 'active' }],
  layers: [
    { code: 'networks', name_en: 'Networks', name_ar: 'الشبكات', kind: 'networks', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#0f766e', sort_order: 10, is_active: true },
    { code: 'sites', name_en: 'Sites', name_ar: 'المواقع', kind: 'sites', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#1d4ed8', sort_order: 20, is_active: true },
    { code: 'geofence', name_en: 'Geofence', name_ar: 'السياج الجغرافي', kind: 'geofence', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#9333ea', sort_order: 40, is_active: true },
  ],
  networks: [],
  summary: {
    networks: 0, assigned_sites: 0, unassigned_sites: 0, sites_without_coordinates: 0,
    open_tasks: 0, late_tasks: 0, field_pending: 0, field_outside_geofence: 0,
  },
  as_of: '2026-12-15T00:00:00.000Z',
};

export const gisHandlers = [
  http.get(`${B}/gis/overview`, () => guard() ?? HttpResponse.json(overview)),
  http.post(`${B}/gis/networks`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: crypto.randomUUID(), project_code: b.project_code ?? 'program', code: b.code, name_en: b.name_en, sites: [], site_count: 0 }, { status: 201 });
  }),
  http.put(`${B}/gis/networks/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, ...b, sites: [], site_count: 0 });
  }),
  http.post(`${B}/gis/networks/:id/sites`, ({ params }) => guard() ?? HttpResponse.json({ id: params.id, sites: [], site_count: 0 })),
  http.delete(`${B}/gis/networks/:id/sites/:siteId`, ({ params }) => guard() ?? HttpResponse.json({ id: params.id, sites: [], site_count: 0 })),
  http.put(`${B}/gis/layers`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { layers: unknown[] };
    return HttpResponse.json(b.layers);
  }),
  http.get(`${B}/gis/route`, () => guard() ?? HttpResponse.json({
    network_id: '', provider: 'osm', start: { lat: 32.9, lon: 13.2 }, stops: [], total_m: 0,
    navigation_link: '', sites_without_coordinates: 0,
  })),
  http.post(`${B}/gis/field-collections`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({
      id: crypto.randomUUID(), client_id: b.client_id, site_id: b.site_id,
      geofence_status: 'unknown', distance_m: null, state: 'pending', replayed: false,
      created_at: new Date().toISOString(),
    }, { status: 201 });
  }),
  http.get(`${B}/gis/field-collections`, () => guard() ?? HttpResponse.json([])),
  http.post(`${B}/gis/field-collections/:id/review`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, state: b.state });
  }),
  http.get(`${B}/gis/report`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (new URL(request.url).searchParams.get('format') === 'csv') {
      return new HttpResponse('project_code,network_code,site_code\n', { headers: { 'Content-Type': 'text/csv' } });
    }
    return HttpResponse.json({ rows: [] });
  }),
  http.post(`${B}/gis/ai-drafts`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({
      id: crypto.randomUUID(), state: 'draft', prompt: b.prompt,
      draft: { findings: [], applied: false }, created_at: new Date().toISOString(),
    }, { status: 201 });
  }),
  http.post(`${B}/gis/ai-drafts/:id/decide`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, state: b.state, draft: { applied: false } });
  }),
];

