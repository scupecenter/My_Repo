// Settings mock state and helpers split out of handlers.settings.ts
// (SKILLS-FIX-20261218-26). No behaviour change: the handlers import them back.
import type { FlowSettings } from '@/api/dashboardFlow';
import { DEFAULT_DISPLAY_NAME, SYSTEM_IDENTIFIER } from '@/lib/engines';
import { HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { Holiday, NotificationPolicyInput, SlaPublishPreview, SlaRuleSet, SlaTaskRule, TeamScopeMatchInput, TeamSpecialization, WeightSet } from '@/api/types';
import { tripoliToday } from '@/lib/today';
import { weightIssues } from '@/lib/weights';
import { NAV_SIDE } from '@/lib/navLayout';
import { sblock, fieldForms, CARD_KEYS, db, identity, loginBgSlots, loginPage, viewer, type FieldFormQcPointRec, type FieldFormRow } from './db';
import { BRANDS } from '@/lib/brands';
import { guard, problem } from './handlers';
import { byId, staffRef, uid } from './ids';
import { STAFF } from './staff';
import type { TableDisplaySetting } from '@/api/display';
import { UI_FEATURES_SEED, type UiFeaturesSetting } from '@/api/uiFeatures';
import { CONNECT_MOBILE_SEED } from '@/api/connectMobile';
import { CALENDAR_CODES, CATALOGUE, initCfg, OPEN_TASKS, SCENARIOS, START_EVENT_CODES, TASK_DEFS, type SlaSetRec, type WeightRec } from './settingsData';
import { newDeviceState } from './newDevice';
import { passkeyState } from './passkeys';

export const B = API_BASE;
// 9886: the due-date overdue escalation policy (off by default; email/push stay off)
export interface DdeState { enabled: boolean; overdue_days: number[]; escalate_after_days: number; quiet_start: number; quiet_end: number; channels: { in_app: boolean; email: boolean; push: boolean }; version: number }
export const DDE = (): DdeState => { const c = C() as ReturnType<typeof C> & { dueDateEscalation?: DdeState }; return (c.dueDateEscalation ??= { enabled: false, overdue_days: [1, 3, 7], escalate_after_days: 3, quiet_start: 22, quiet_end: 7, channels: { in_app: true, email: false, push: false }, version: 0 }); };
export const TODAY = '2026-10-25';
export const C = () => db().cfg;
export const flowConfig = (): FlowSettings => { const c = C() as ReturnType<typeof C> & { flow?: FlowSettings }; return c.flow ??= { enabled: true, weeks: 12, task_series: true, version: 0 }; };

/** W8 (0.15.64): the defaults of the Display menu, the seed look until an admin saves them. */
export const TD = () => (C().tableDisplay ??= { defaults: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true, select_all_max: 2000, rangeedit: true, pastemax: 500 }, version: 0 } as TableDisplaySetting);
/** 0.15.102: the interface features, the seed until an admin saves them. */
/** One saved ui.features section (for the handlers of other screens that read a setting). */
export const getUiFeaturesSection = (name: string): unknown => (UF().sections as unknown as Record<string, unknown>)[name];
export const UF = () => (C().uiFeatures ??= { sections: structuredClone(UI_FEATURES_SEED), version: 0 } as UiFeaturesSetting);
/** 0.15.9669 (migration 9669): the PMO allocation settings (the PMO type is a setting; it gates no feature). */
export const pmoAllocSettings = { pmo_type: null as string | null, default_mode: 'hours', default_weekly_hours: 40, over_allocation_pct: 100, request_ttl_days: 7, simulation_weeks: 8, notify_decisions: false, reallocation_enabled: false, reallocation_go_live_weight: 60, reallocation_capacity_weight: 40, reallocation_min_score: 50, reallocation_horizon_weeks: 8, qualification_guard_enabled: false, qualification_warn_only: false, qualification_mode: 'off', qualification_min_levels: {} as Record<string, string>, qualification_proof_required_skills: [] as string[], qualification_certificate_codes: {} as Record<string, string>, critical_skill_codes: [] as string[], critical_skill_requirements: [] as { skill_code: string; min_level?: string | null; mandatory_certificate?: boolean; certificate_code?: string | null; require_evidence?: boolean; require_expiry?: boolean }[], qualification_warn_days: 30, qualification_waiver_enabled: true, qualification_waiver_max_days: 366, qualification_notify_enabled: false, initiation_ai_draft_enabled: false, version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
/** A mock store saved before 0.9.1 has no match table, one saved before 0.12.9 no catalogue: start it from the seed. */
export const SM = () => (C().scopeMatch?.catalogue ? C().scopeMatch : (C().scopeMatch = initCfg().scopeMatch));
interface PtmState { map: { source: string; party_type: string }[]; party_types: string[]; company_types: string[]; version: number; can_edit: boolean }
export const PTM = (): PtmState => { const c = C() as ReturnType<typeof C> & { partyTypeMap?: PtmState }; return (c.partyTypeMap ??= { map: [{ source: 'cwcontractor', party_type: 'cw_contractor' }, { source: 'tevendor', party_type: 'te_vendor' }, { source: 'gecol', party_type: 'gecol' }, { source: 'gecolcontractor', party_type: 'gecol' }, { source: 'hlc', party_type: 'hlc' }, { source: 'supplier', party_type: 'supplier' }, { source: 'landlord', party_type: 'landlord' }, { source: 'other', party_type: 'other' }], party_types: ['cw_contractor', 'te_vendor', 'gecol', 'hlc', 'supplier', 'landlord', 'other'], company_types: ['CW Contractor', 'TE Vendor', 'GECOL Contractor', 'Dismantle Contractor', 'In-House', 'Other'], version: 8, can_edit: isAdmin() }); };
export const CR = () => (C().contractorRules ??= initCfg().contractorRules);
/** Contractor performance (contract 0.15.89): demo thresholds, kept in memory; the report is computed from them in the mock like the API does. */
export const PERF_DEFAULT = { min_sample: 3, snag_overdue_pct: { amber: 10, red: 25 }, snag_return_pct: { amber: 20, red: 40 }, quality_fail_pct: { amber: 10, red: 20 }, contract_expiry_days: { amber: 60, red: 15 } };
interface AlertRuleRow {
  id: string; code: string; kind: 'weekly_status_missing' | 'record_idle' | 'task_overdue' | 'kpi_threshold' | 'advance_unsettled' | 'invoice_due_soon' | 'link_orphans' | 'sla_breach' | 'link_empty' | 'dlp_ending' | 'result_failed' | 'date_approaching' | 'stock_below_reorder' | 'region_progress_drop' | 'stuck_site' | 'contractor_rejection_spike' | 'link_conflict' | 'company_doc_expiry'; params: Record<string, unknown>; audience: Record<string, unknown>;
  title_en: string; title_ar: string; body_en: string; body_ar: string; link: string | null; enabled: boolean; locked: boolean; version: number;
  created_at: string; updated_at: string;
}
export const ALERT_RULES: AlertRuleRow[] = [
  {
    id: '00000000-0000-4000-8000-000000000001', code: 'weekly-status-missing', kind: 'weekly_status_missing', params: {}, audience: { type: 'system_admin' },
    title_en: 'Weekly status missing: {{region}}', title_ar: 'تحديث أسبوعي مفقود: {{region}}',
    body_en: 'No Weekly status update was filed for {{region}} this working week.', body_ar: 'لم يُقدَّم تحديث الحالة الأسبوعي لمنطقة {{region}} هذا الأسبوع.',
    link: '/project-status', enabled: true, locked: false, version: 1, created_at: '2026-11-27T00:00:00.000Z', updated_at: '2026-11-27T00:00:00.000Z',
  },
];

/** Automation rules (I-1 stage 1, contract 0.15.4297, migration 4297): trigger + conditions + actions, kept in memory like ALERT_RULES. */
export interface AutomationFlowRow {
  id: string; code: string; name_en: string; name_ar: string; trigger: Record<string, unknown>; conditions: Record<string, unknown> | null;
  actions: Record<string, unknown>[]; enabled: boolean; is_starter: boolean; armed_at: string | null; version: number; created_at: string; updated_at: string;
}
export const AUTOMATION_FLOWS: AutomationFlowRow[] = [
  {
    id: '00000000-0000-4000-8000-000000000002', code: 'issue-approved-notify', name_en: 'Issue approved', name_ar: 'اعتماد مشكلة',
    trigger: { kind: 'state_changed', register_key: 'issues', to: ['approved'] }, conditions: null,
    actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'Issue approved: {{record}}', title_ar: 'تم اعتماد مشكلة: {{record}}', body_en: '{{record}} was approved.', body_ar: 'تم اعتماد {{record}}.' }],
    enabled: false, is_starter: false, armed_at: null, version: 1, created_at: '2026-12-07T00:00:00.000Z', updated_at: '2026-12-07T00:00:00.000Z',
  },
  // 99982 starter rules, all OFF (cross-register; entry_holders on the idle draft)
  { id: '00000000-0000-4000-8000-000000000082', code: 'starter-late-approval', name_en: 'Late approval reminder to the ball holder', name_ar: 'تذكير باعتماد متأخر لمن عليه الدور', trigger: { kind: 'record_idle', state: 'in_approval', days: 3 }, conditions: null, actions: [{ type: 'notify', audience: { type: 'ball_holder' }, title_en: 'Waiting for your approval: {{record}}', title_ar: 'بانتظار اعتمادك: {{record}}', body_en: '{{record}} ({{register}}) has waited in approval for at least {{days}} days.', body_ar: '{{record}} ({{register}}) ينتظر الاعتماد منذ {{days}} أيام على الأقل.' }], enabled: false, is_starter: true, armed_at: null, version: 1, created_at: '2026-12-23T00:00:00.000Z', updated_at: '2026-12-23T00:00:00.000Z' },
  { id: '00000000-0000-4000-8000-000000000083', code: 'starter-idle-entry', name_en: 'Idle draft reminder to the people who enter', name_ar: 'تذكير بمسودة بلا حركة لمن يدخل البيانات', trigger: { kind: 'record_idle', state: 'entry', days: 14 }, conditions: null, actions: [{ type: 'notify', audience: { type: 'entry_holders' }, title_en: 'Draft idle for {{days}} days: {{record}}', title_ar: 'مسودة بلا حركة منذ {{days}} يوما: {{record}}', body_en: '{{record}} ({{register}}) has been a draft for at least {{days}} days. Submit it or void it.', body_ar: '{{record}} ({{register}}) مسودة منذ {{days}} يوما على الأقل. قدّمها أو ألغها.' }], enabled: false, is_starter: true, armed_at: null, version: 1, created_at: '2026-12-23T00:00:00.000Z', updated_at: '2026-12-23T00:00:00.000Z' },
  { id: '00000000-0000-4000-8000-000000000084', code: 'starter-returned', name_en: 'Tell the people who enter when a record is returned', name_ar: 'إبلاغ من يدخل البيانات عند إعادة سجل', trigger: { kind: 'state_changed', to: ['returned'] }, conditions: null, actions: [{ type: 'notify', audience: { type: 'ball_holder' }, title_en: 'Returned to you: {{record}}', title_ar: 'أُعيد إليك: {{record}}', body_en: '{{record}} ({{register}}) is back in {{state}}.', body_ar: '{{record}} ({{register}}) عاد إلى حالة {{state}}.' }], enabled: false, is_starter: true, armed_at: null, version: 1, created_at: '2026-12-23T00:00:00.000Z', updated_at: '2026-12-23T00:00:00.000Z' },
  { id: '00000000-0000-4000-8000-000000000085', code: 'starter-weekly-status', name_en: 'Weekly status missing', name_ar: 'التحديث الأسبوعي غير مسلّم', trigger: { kind: 'weekly_status_missing' }, conditions: null, actions: [{ type: 'notify', audience: { type: 'system_admin' }, title_en: 'Weekly status missing: {{region}}', title_ar: 'التحديث الأسبوعي غير مسلّم: {{region}}', body_en: 'No weekly status update for {{region}} for the week of {{week}}.', body_ar: 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.' }], enabled: false, is_starter: true, armed_at: null, version: 1, created_at: '2026-12-23T00:00:00.000Z', updated_at: '2026-12-23T00:00:00.000Z' },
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
export const AUTOMATION_CATALOGUE = {
  triggers: [{ kind: 'state_changed', params: ['register_key', 'to'] }, { kind: 'date_reached', params: ['register_key', 'date_field', 'days_before', 'days_after'] }, { kind: 'record_idle', params: ['register_key', 'state', 'days'] }, { kind: 'version_created', params: ['register_key'] }, { kind: 'weekly_status_missing', params: [] }, { kind: 'pmo_event', params: ['event'] }, { kind: 'engine_event', params: ['source', 'event'] }, { kind: 'record_event', params: ['register_key', 'event', 'field'] }, { kind: 'scheduled', params: ['every_hours'] }],
  pmo_events: ['gate_decided', 'demand_accepted'],
  record_events: ['created', 'updated', 'field_changed'],
  engine_sources: ['pmo', 'approval', 'task', 'register', 'finance', 'integration', 'notification', 'report', 'document', 'calendar'],
  states: ['submitted', 'in_review', 'approved', 'returned'],
  record_states: ['entry', 'in_review', 'in_approval', 'approved'],
  audiences: ['system_admin', 'module', 'group', 'role', 'ball_holder', 'entry_holders', 'explicit'],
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
export const pmfSettingsView = () => ({ base_currency: pmfSettings.base_currency, match_tolerance_pct: pmfSettings.match_tolerance_pct, require_invoice_match: pmfSettings.require_invoice_match, pmo_type: 'controlling', updated_at: null, updated_by: null, version: pmfSettings.version, can_edit: isAdmin() });
export type PmfSource = { id: string; name: string; funder_party_id: string | null; funder_name: string | null; site_id: string | null; site_code: string | null; site_name: string | null; contract_ref: string | null; currency: string; committed_amount: number; committed_base: number | null; disbursed: number | null; disbursed_base: number | null; remaining: number | null; remaining_base: number | null; rates_missing: boolean; disbursements: number; status: 'active' | 'closed'; notes: string | null; created_at: string; updated_at: string };
let pmfSources: PmfSource[] = [];
let pmfRates: { id: string; from_currency: string; to_currency: string; rate: number; effective_date: string; source: string | null; created_at: string }[] = [];
let pmfClasses: { scope: 'site' | 'party'; ref: string; cost_class: 'capex' | 'opex'; updated_at: string; updated_by: null }[] = [];
type PmfMatch = { id: string; invoice_entity_id: string; matched_amount: number; currency: string; note: string | null; created_at: string };
export type PmfEntry = { id: string; source: 'invoice' | 'advance' | 'manual'; entry_ref: string; entry_date: string; amount: number; currency: string; description: string | null; matched_total: number; matched_count: number; status: 'matched' | 'partial' | 'unmatched'; matches: PmfMatch[]; created_at: string };
let pmfEntries: PmfEntry[] = [];
export const pmfEntryStatus = (e: PmfEntry): PmfEntry['status'] => (e.matched_total === 0 ? 'unmatched' : Math.abs(e.matched_total) >= Math.abs(e.amount) ? 'matched' : 'partial');
export const pmfRecon = () => {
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
export const notificationIntelligence = { enabled: false, fatigue_cap_per_day: 50, collapse_window_minutes: 60, urgent_score_floor: 80, kind_weights: { security_alert: 90, approval_due: 70, task_rejected: 60, no_holder: 65, sla_negative_duration: 75 } as Record<string, number>, role_weights: { admin: 5, member: 0 } as Record<string, number>, deadline_window_hours: 72, deadline_boost: 20, fatigue_cap_by_role: {} as Record<string, number>, smart_send_time_enabled: false, quiet_start_hour: 22, quiet_end_hour: 7, send_step_minutes: 30, max_defer_hours: 12, conflict_notify_owner: false, conflict_dedupe_window_hours: 24, version: 1, updated_at: null as string | null };
let PC = { enabled: false, version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
let scoreCfg = { weights: { schedule: 25, quality: 25, snags: 10, delays: 10, cost_of_delay: 10, completed_work: 10, compliance: 5, responsiveness: 5 } as Record<string, number>, adjust_bound: 10 as number, delay_ceiling: 30, grace_days: 7, cost_ceiling_pct: 10, version: 1 };
let scoreAdj: { points: number; reason: string } | null = null;
// K8 custom factors and K7 frozen months (migrations 1180, 1181)
export interface CF { code: string; label_en: string; label_ar: string; measure: string; good: number; bad: number; weight: number; party_types: string[]; enabled: boolean }
export const MEASURES = ['snags_overdue_pct', 'snags_returned_pct', 'quality_fail_pct', 'orders_open_pct', 'tasks_late_pct', 'late_days', 'issue_delay_days', 'sites_started_in_time_pct', 'avg_days_access_to_start', 'avg_days_assigned_to_access'];
let customF: { factors: CF[]; version: number } = { factors: [], version: 1 };
let frozen: { period: string; total: number; rank: number; rank_of: number }[] = [{ period: '2026-10', total: 70, rank: 1, rank_of: 1 }];
export const scoreOf = () => {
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
export const FL_RANGES = { company_file_max_mb: { default: 25, min: 1, max: 200 }, media_export_max_items: { default: 1000, min: 10, max: 5000 }, presence_minutes: { default: 5, min: 1, max: 60 }, finance_scan_max_rows: { default: 200, min: 50, max: 5000 } };
let enginesState = { import: { enabled: true, paste_max_rows: 5000, inbox_enabled: true }, export: { enabled: true, notify_on_done: true, retention_days: 7 }, templates: { enabled: true, render_preview: true, sanitize_html: true }, version: 0, can_edit: true };
let flState = { company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200, version: 0, updated_at: null as string | null, updated_by: null };
let cmPushKeys = { apns_configured: false, fcm_configured: false, apns_env_configured: false, fcm_env_configured: false, updated_at: null as string | null, can_edit: true }; // 9732 push keys, write-only
let cmState = { ...structuredClone(CONNECT_MOBILE_SEED), kill_switch: false, offline_enabled: true, offline_conflict_rule: { rule: 'manual_review', autoResolve: false, keepBothVersions: true, notifyOnConflict: true }, bearer_write_enabled: false, max_devices_per_user: 3, push_enabled: true, push_bundle_id: 'app.workspace.connect', push_apns_enabled: false, push_fcm_enabled: false, push_apns_sandbox: false, push_apns_team_id: '', push_apns_key_id: '', push_fcm_project_id: '', version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null }; // 9732 Connect Mobile full contract
let mcState = { enabled: false, version: 0, updated_at: null as string | null, updated_by: null as unknown };
export const flEnv = [{ key: 'WORKSPACE_IMPORT_MAX_BYTES', value: 5242880, source: 'default' }, { key: 'WORKSPACE_IMPORT_MAX_UNCOMPRESSED_BYTES', value: 52428800, source: 'default' }, { key: 'WORKSPACE_IMPORT_MAX_ROWS', value: 2000, source: 'default' }];

/** The schedules (contract 0.15.2772): the setting jobs.hours; the defaults are the former code hours. */
export const SC_DEFAULTS = { daily: 2, storage_purge: 3, malware_rescan: 4, integrity: 3 };
export const SC_RUN = ['daily', 'notification_policy', 'storage_purge', 'malware_rescan', 'integrity'];
let scState = { ...SC_DEFAULTS, version: 0, updated_at: null as string | null, updated_by: null };
export const scOut = () => ({ ...scState, defaults: SC_DEFAULTS, run_now: SC_RUN, enabled: true });

export const PERF_ROWS = [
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
export const GECOL_HLC_COUNTS = {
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
export const isAdmin = () => viewer()?.key === 'pm';
export const targetPolicy: { manual_override: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { manual_override: false, version: 1, updated_at: null, updated_by: null };
export const targetPolicyView = () => ({ ...targetPolicy, can_edit: isAdmin() });
export type FieldFormsBody = { code: string; name_en: string; name_ar: string; enabled: boolean; signature: boolean; quality?: Record<string, unknown>; fields: { key: string; label_en: string; label_ar: string; type: string; required: boolean; options: string[]; photo?: string; qc?: { kind: string; severity: string; on_fail: string; blocking: boolean; optional?: boolean; measurement?: { unit: string; min?: number | null; max?: number | null; required: boolean } | null; comment_required_on_fail?: boolean; snag_type_code?: string; snag_scope?: string; ncr_stage?: string; ncr_target_days?: number } }[] }[];
const qcQualityOk = (q: Record<string, unknown> | undefined): boolean => q === undefined || (typeof q === 'object' && q !== null && !Array.isArray(q)
  && Object.keys(q).every((k) => ['enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'decision_sla_days', 'sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision'].includes(k))
  && ['enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision'].every((k) => q[k] === undefined || typeof q[k] === 'boolean')
  && (q.decision_sla_days === undefined || (Number.isInteger(q.decision_sla_days) && (q.decision_sla_days as number) >= 0 && (q.decision_sla_days as number) <= 365))
  && ['sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed'].every((k) => q[k] === undefined || (Number.isInteger(q[k]) && (q[k] as number) >= 0 && (q[k] as number) <= 100)));
export const formKindOk = (f: FieldFormsBody[number]): boolean => /^[a-z0-9_]{2,30}$/.test(f.code) && !!f.name_en?.trim() && typeof f.enabled === 'boolean' && typeof f.signature === 'boolean' && qcQualityOk(f.quality) && Array.isArray(f.fields) && f.fields.length <= 30
  && new Set(f.fields.map((x) => x.key)).size === f.fields.length
  && f.fields.every((x) => /^[a-z0-9_]{2,30}$/.test(x.key) && !!x.label_en?.trim() && ['text', 'longtext', 'number', 'yesno', 'choice', 'check'].includes(x.type) && typeof x.required === 'boolean' && (x.photo === undefined || (['none', 'optional', 'required'].includes(x.photo) && (x.photo === 'none' || x.type === 'check'))) && (x.qc === undefined || (x.type === 'check' && (x.required || x.qc.optional === true) && !(x.qc.optional && x.qc.severity === 'critical') && x.photo === 'required' && ['kcp', 'smart_qc'].includes(x.qc.kind) && ['critical', 'major', 'minor'].includes(x.qc.severity) && ['none', 'snag', 'ncr', 'snag_ncr'].includes(x.qc.on_fail) && typeof x.qc.blocking === 'boolean' && (!['snag', 'snag_ncr'].includes(x.qc.on_fail) || (/^[A-Z][A-Z0-9_]{1,30}$/.test(x.qc.snag_type_code ?? '') && ['CW', 'TE'].includes(x.qc.snag_scope ?? ''))) && (!['ncr', 'snag_ncr'].includes(x.qc.on_fail) || (['CW QC', 'TE QC', 'CW PAC', 'CW FAC', 'TE PAC', 'TE FAC'].includes(x.qc.ncr_stage ?? '') && Number.isInteger(x.qc.ncr_target_days) && (x.qc.ncr_target_days ?? -1) >= 0 && (x.qc.ncr_target_days ?? 366) <= 365)))) && Array.isArray(x.options) && (x.type === 'choice' ? x.options.length >= 2 && x.options.length <= 20 : x.options.length === 0));

/** ISDP-05 mock QC: the points of a submission are pinned on the row at
 *  submit (like field_form_qc_points), so a decision persists and a later
 *  template edit never rewrites a submitted point. */
export type QcKind = FieldFormsBody[number];
export const qcQuality = (kind: QcKind | undefined): Record<string, unknown> => ({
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
export const qcFailed = (f: QcKind['fields'][number], answers: Record<string, unknown>): boolean => {
  const mv = answers[`${f.key}__measurement`];
  const m = f.qc?.measurement;
  return answers[f.key] === false || (!!m && typeof mv === 'number'
    && ((m.min != null && mv < m.min) || (m.max != null && mv > m.max)));
};
export function buildQcPoints(kind: QcKind, row: Pick<FieldFormRow, 'answers' | 'links' | 'client_id' | 'submitted_at'>): FieldFormQcPointRec[] {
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
export function qcPointsOf(row: FieldFormRow): FieldFormQcPointRec[] {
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
export function qcStateOf(row: FieldFormRow) {
  const kind = fieldForms().forms.find((f) => f.code === row.form_code) as QcKind | undefined;
  const points = qcPointsOf(row);
  return {
    id: row.id, form_code: row.form_code, site_id: row.site_id,
    executor_id: row.submitted_by?.id ?? null, submitted_at: row.submitted_at,
    quality: kind?.quality ?? {}, points, overall: qcOverallOf(points, kind),
  };
}
export const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));
export const fields = (...errors: { path: string; code: string }[]) => problem(422, 'validation_failed', 'Validation failed', { errors });
export const reasonErr = (r?: string) => ((r ?? '').trim().length < 3 || (r ?? '').length > 1000 ? fields({ path: '/reason', code: 'required' }) : null);
export const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
type SvItem = { group: string; key: string; kind: 'int' | 'int_list' | 'bool' | 'enum'; min?: number; max?: number; min_items?: number; max_items?: number; values?: string[]; default: number | number[] | boolean | string };
export const SV_CATALOGUE: SvItem[] = [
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
export const svState = { version: 0, values: {} as Record<string, unknown> };
export const svOut = (group: string) => {
  const items = SV_CATALOGUE.filter((c) => c.group === group);
  if (!items.length) return null;
  return { group, version: svState.version, items: items.map((c) => ({ ...c, group: undefined, value: svState.values[c.key] ?? c.default, is_set: c.key in svState.values })), updated_at: null, updated_by: null };
};
export const ver = (req: Request, v: number) => { const h = req.headers.get('If-Match'); return h && Number(h.replace(/"/g, '')) !== v ? problem(412, 'precondition_failed', 'Changed by someone else; reload') : null; };
export const SC_SCOPES = ['system', 'global', 'project', 'user', 'device'];
export const scRows: { key: string; scope: string; owner: string | null; value: unknown; updated_at: string }[] = [];

/** Settings registry mock (9642): the three cards' keys with their declarations, defaults unchanged. */
interface RegItem { key: string; group: string; kind: string; default: unknown; value: string; current_value: unknown; is_set: boolean; value_version: number; owner_door: string; screen: string; description: string; scopes: string[]; validation: Record<string, unknown>; editor: { control: string; section: string; label_en: string; label_ar: string; order: number }; audit_policy: { reason_required: boolean; step_up: boolean; confirm: boolean }; consumers: { surface: string; route: string; en: string; ar: string }[]; sensitive: boolean; layers: unknown[]; updated_at: string | null; updated_by_name: string | null }
const regSeed = (): RegItem[] => [
  { key: 'require_mfa', group: 'security', kind: 'bool', default: false, value: 'false', current_value: false, is_set: false, value_version: 0, owner_door: 'auth_mfa_required', screen: '/settings/passkeys', description: 'MFA is required at sign-in and step-up. Off until IT enables MFA.', scopes: ['global'], validation: {}, editor: { control: 'switch', section: 'security/passkeys', label_en: 'Require MFA at sign-in', label_ar: 'اشتراط التحقق بخطوتين عند تسجيل الدخول', order: 90 }, audit_policy: { reason_required: true, step_up: true, confirm: true }, consumers: [{ surface: 'web', route: '/admin/settings/security/passkeys', en: 'Sign-in MFA requirement', ar: 'اشتراط التحقق بخطوتين عند الدخول' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
  { key: 'notify_admins.cooldown_minutes', group: 'notifications', kind: 'int', default: 60, value: '60', current_value: 60, is_set: false, value_version: 0, owner_door: 'me_notify_admins', screen: '/settings/notification-policy', description: 'Minutes between two notify-admins requests of one user (1 to 1440).', scopes: ['global'], validation: { min: 1, max: 1440 }, editor: { control: 'number', section: 'alerts/policy', label_en: 'Notify-admins cooldown (minutes)', label_ar: 'فترة انتظار إشعار المسؤولين (دقائق)', order: 90 }, audit_policy: { reason_required: true, step_up: false, confirm: false }, consumers: [{ surface: 'web', route: '/admin/settings/alerts/policy', en: 'Notify-admins cooldown', ar: 'فترة انتظار إشعار المسؤولين' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
  { key: 'imports.master_order_status_derived', group: 'imports', kind: 'object', default: { open: 'Active', completed: 'Completed', completion_field: null }, value: '{"open":"Active","completed":"Completed","completion_field":null}', current_value: { open: 'Active', completed: 'Completed', completion_field: null }, is_set: false, value_version: 0, owner_door: 'settings_guarded_keys', screen: '/settings/imports', description: 'The derived order status of a master import (open/completed).', scopes: ['global'], validation: { required_keys: ['open', 'completed', 'completion_field'] }, editor: { control: 'json', section: 'data/imports', label_en: 'Master import derived order status', label_ar: 'حالة الطلب المشتقة في استيراد الماستر', order: 90 }, audit_policy: { reason_required: true, step_up: false, confirm: true }, consumers: [{ surface: 'web', route: '/admin/settings/data/imports', en: 'Master import derivation', ar: 'اشتقاق استيراد الماستر' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
  { key: 'document_engine', group: 'data', kind: 'object', default: { enabled: true, template_generation: true, import_enabled: true, master_import_enabled: true, export_enabled: true, scheduled_exports_enabled: true, unattended_schedules: true, require_preview_before_apply: true, require_approval: true, allow_rollback: true, rollback_window_hours: 720, mapping_wizard_enabled: true, mapping_min_score_percent: 72, cleanup_whitespace: true, cleanup_dates: true, cleanup_lists: true, max_preview_rows: 200, max_schedules_per_user: 50, schedule_min_interval_hours: 1, audit_retention_days: 365, job_retention_days: 180, notify_on_done: true, notify_on_failure: true }, value: '{}', current_value: { enabled: true, template_generation: true, import_enabled: true, master_import_enabled: true, export_enabled: true, scheduled_exports_enabled: true, unattended_schedules: true, require_preview_before_apply: true, require_approval: true, allow_rollback: true, rollback_window_hours: 720, mapping_wizard_enabled: true, mapping_min_score_percent: 72, cleanup_whitespace: true, cleanup_dates: true, cleanup_lists: true, max_preview_rows: 200, max_schedules_per_user: 50, schedule_min_interval_hours: 1, audit_retention_days: 365, job_retention_days: 180, notify_on_done: true, notify_on_failure: true }, is_set: true, value_version: 1, owner_door: 'admin_save_setting', screen: '/admin/settings/data/document-engine', description: 'Unified Document & Template Engine switches (12703).', scopes: ['global'], validation: { required_keys: ['enabled'] }, editor: { control: 'json', section: 'data/document-engine', label_en: 'Document & template engine', label_ar: 'محرك المستندات والقوالب', order: 102 }, audit_policy: { reason_required: true, step_up: true, confirm: true }, consumers: [{ surface: 'web', route: '/admin/settings/data/document-engine', en: 'Document engine settings screen', ar: 'شاشة إعدادات محرك المستندات' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
  { key: 'contractors_portal', group: 'contractors', kind: 'object', default: { enabled: false, tasks_enabled: false, date_proposals_enabled: false, documents_enabled: false, related_enabled: false, offline_enabled: false, signed_links_enabled: false, notify_enabled: false, require_gps_for_photos: false, ipc_enabled: false, rfi_enabled: false, submittal_enabled: false, signed_link_ttl_minutes: 15, max_tasks: 500 }, value: '{}', current_value: { enabled: false, tasks_enabled: false, date_proposals_enabled: false, documents_enabled: false, related_enabled: false, offline_enabled: false, signed_links_enabled: false, notify_enabled: false, require_gps_for_photos: false, ipc_enabled: false, rfi_enabled: false, submittal_enabled: false, signed_link_ttl_minutes: 15, max_tasks: 500 }, is_set: false, value_version: 0, owner_door: 'admin_save_setting', screen: '/admin/settings/registers/contractors', description: 'Contractors/vendors portal workspace switches, signed-link TTL and task cap; all off until a System Admin activates the portal and each feature (12730).', scopes: ['global'], validation: { required_keys: ['enabled', 'tasks_enabled', 'date_proposals_enabled', 'documents_enabled', 'related_enabled', 'offline_enabled', 'signed_links_enabled', 'notify_enabled', 'require_gps_for_photos', 'ipc_enabled', 'rfi_enabled', 'submittal_enabled', 'signed_link_ttl_minutes', 'max_tasks'] }, editor: { control: 'json', section: 'contractors/portal', label_en: 'Contractors/vendors portal workspace', label_ar: 'مساحة عمل بوابة المقاولين والمورّدين', order: 120 }, audit_policy: { reason_required: true, step_up: true, confirm: true }, consumers: [{ surface: 'web', route: '/admin/settings/registers/contractors', en: 'Contractors/vendors portal workspace settings', ar: 'إعدادات مساحة عمل بوابة المقاولين والمورّدين' }], sensitive: false, layers: [], updated_at: null, updated_by_name: null },
];
export const regItems: RegItem[] = regSeed();
export const resetRegItems = () => { regItems.splice(0, regItems.length, ...regSeed()); };
export const regBody = () => ({ items: regItems, version: 1, total: regItems.length, no_screen: 0, unverified: 0 });
export const scOwner = (scope: string, project?: string | null, user?: string | null, device?: string | null) => (scope === 'project' ? project || null : scope === 'user' ? user || null : scope === 'device' ? device || null : null);
/** PMO-13 (decision PMO-D01): the PMO type, starting in controlling, with the governance of each type. */
export const PMO_TYPE_VALUES = ['supportive', 'controlling', 'directive', 'strategic'];
export type PmoType = 'supportive' | 'controlling' | 'directive' | 'strategic';
export const PMO_TYPE_GOV: Record<PmoType, { type: PmoType; approval_routing: string; compliance_mandatory: boolean; direct_management: boolean; decision_rights: string; gates_features: boolean; gates_settings: boolean }> = {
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
export const pmoTypeView = () => ({ type: pmoTypeState.type, governance: PMO_TYPE_GOV[pmoTypeState.type], source: pmoTypeState.source, types: PMO_TYPE_VALUES.map((v) => PMO_TYPE_GOV[v as PmoType]), can_edit: isAdmin(), governance_limits: pmoLimitsState });
export const ref = (e: string) => ({ id: uid(e), display_name: byId(e).name_en, employee_id: e });
export const me = () => ref(viewer()!.employee_id!);
const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const int = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
export const headerAliases: { register: string; template_header: string; alias: string; label: string; is_active: boolean }[] = [{ register: 'acquisition', template_header: 'Candidate', alias: 'candidate name', label: 'Candidate Name', is_active: true }];
export const body = async <T,>(r: Request) => ((await r.json().catch(() => ({}))) ?? {}) as T;

// ---- 0.2.6 helpers: rule sets and weight sets
export const slaOut = ({ _rev, ...x }: SlaSetRec): SlaRuleSet => (void _rev, x);
export const slaSummary = ({ rules, ...x }: SlaRuleSet) => (void rules, ((s) => { delete (s as { _rev?: number })._rev; return s; })({ ...x }));
export const wOut = ({ _rev, ...x }: WeightRec): WeightSet => (void _rev, x);
export const canon = (rules: SlaTaskRule[]) => [...rules].sort((a, b) => a.task_code.localeCompare(b.task_code)).map((r) => ({ ...r, overrides: r.overrides ?? [] }));
export const wCanon = (w: WeightSet) => w.activities.map((a) => ({ c: a.code, w: a.weight, n: a.name_en, na: a.name_ar ?? null, i: a.items.map((i) => [i.code, i.weight, i.name_en, i.name_ar ?? null, i.unit ?? null, i.measure_rule ?? null]) }));

/** Effective date rules shared by the previews and the publishes: required, not in the past (Africa/Tripoli), after the latest published version. */
export function dateErrs(d: string | undefined, kind: 'sla' | 'weights', code?: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d ?? '')) return [{ path: '/effective_date', code: 'required' }];
  if (d! < tripoliToday()) return [{ path: '/effective_date', code: 'effective_date_in_past' }];
  const last = (kind === 'sla' ? C().slaSets : C().weightSets.filter((w) => w.code === code)).filter((s) => s.status === 'published').map((s) => s.effective_from!).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).pop();
  return last && d! <= last ? [{ path: '/effective_date', code: 'effective_date_not_after_current' }] : [];
}

/** The comparison form of a name (p4b_norm of migration 0061): lower case, spaces and punctuation removed. */
let reminderDays = 14;
export const calEngine = { enabled: false, version: 1 };
const specNorm = (s: string) => s.trim().toLowerCase().replace(/[\s\p{P}]+/gu, '');
export type Cat = TeamSpecialization & { is_active?: boolean };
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
export const matchRules = (m: { catalogue: Cat[]; scopes: unknown[] }) => JSON.stringify({ s: m.scopes, c: m.catalogue.filter((c) => c.is_active).map((c) => [c.code, c.group, c.aliases]).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) });

/** Closed-schema validation of SLA rule items; `min_exceeds_max` sits on the max_working_days path. Exported for unit tests. */
export function validateSlaRules(rules: (SlaTaskRule & { __i?: number })[]) {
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
export function slaPreview(x: SlaRuleSet, effective_date: string): SlaPublishPreview {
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

export type WeightInput = { reason: string; activities: { code: string; name_en: string; name_ar?: string | null; weight: number; items?: { code: string; name_en: string; name_ar?: string | null; weight: number; unit?: string | null; measure_rule?: string | null; source?: string | null }[] }[] } & Record<string, unknown>;
const w3 = (n: unknown) => typeof n === 'number' && n >= 0 && n <= 100 && Math.abs(Math.round(n * 1000) - n * 1000) < 1e-6;
const CODE = /^[A-Za-z0-9._-]{1,20}$/;
/** Closed-schema checks of a weight set body (not the 100% rule, which the preview and publish apply). */
export function validateWeightInput(b: WeightInput) {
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
export function weightErrors(set: Pick<WeightSet, 'activities'>) {
  return weightIssues(set).map((i) => ({ path: i.level === 'activities' ? '/activities' : `/activities/${set.activities.findIndex((a) => a.code === i.activity)}/items`, code: 'weights_must_total_100', message: `Total is ${i.sum}, not 100` }));
}
const DONE: Record<string, number> = { a1: 100, a2: 90, a3: 70, a4: 55, a5: 40, a6: 20, a7: 10, a8: 0 };
export const contrib = (a?: { code: string; weight: number }) => (a ? Math.round(a.weight * (DONE[a.code] ?? 50)) / 100 : 0);
export const progress = (s: Pick<WeightSet, 'activities'>) => Math.round(s.activities.reduce((n, a) => n + contrib(a), 0) * 10) / 10;

/** Q440: the confirmation state, with what stops a confirmation (the current and the next year need holidays, none tentative). A store saved before 0.14.2 starts from the seed. */
export const CC = () => (C().calConfirm ??= initCfg().calConfirm);
export const AL = () => (C().approvalLimits ??= initCfg().approvalLimits);
export const MP = () => (C().mailPolicy ??= initCfg().mailPolicy);
export const MK = () => (C().mailKinds ??= initCfg().mailKinds);
/** 0.15.1: nav.layout (a store saved before 0.15.1 starts from the seed). */
/** 0.15.190: the admin lock keys, kept in memory like the other small settings of the mock (both off by default). */
export const locks: { block_public_sharing: boolean; disable_export: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { block_public_sharing: false, disable_export: false, version: 1, updated_at: null, updated_by: null };
/** 0.15.312: the operational limits (catalogue and defaults as ops_limits_catalogue() in migration 0402); a limit that was never saved reads as its default. */
export const OPS_CATALOGUE: { key: string; group: string; unit: string; default: number; min: number; max: number }[] = [
  { key: 'users.return_claims_on_deactivation', group: 'sessions', unit: 'switch', default: 1, min: 0, max: 1 },
  { key: 'session.max_concurrent', group: 'security', unit: 'sessions', default: 0, min: 0, max: 50 },
  { key: 'session.trusted_device_days', group: 'security', unit: 'days', default: 0, min: 0, max: 365 },
  { key: 'password.min_length', group: 'security', unit: 'characters', default: 12, min: 8, max: 64 },
  { key: 'password.max_length', group: 'security', unit: 'characters', default: 128, min: 32, max: 128 },
  { key: 'password.require_upper', group: 'security', unit: 'switch', default: 0, min: 0, max: 1 },
  { key: 'password.require_lower', group: 'security', unit: 'switch', default: 0, min: 0, max: 1 },
  { key: 'password.require_digit', group: 'security', unit: 'switch', default: 0, min: 0, max: 1 },
  { key: 'password.require_symbol', group: 'security', unit: 'switch', default: 0, min: 0, max: 1 },
  { key: 'login.lock_attempts', group: 'security', unit: 'attempts', default: 5, min: 0, max: 20 },
  { key: 'login.lock_minutes', group: 'security', unit: 'minutes', default: 15, min: 1, max: 1440 },
  { key: 'invitations.enabled', group: 'security', unit: 'switch', default: 1, min: 0, max: 1 },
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
  { key: 'rate.global_per_minute', group: 'rates', unit: 'per_minute', default: 1200, min: 0, max: 60000 },
  { key: 'rate.global_ip_per_minute', group: 'rates', unit: 'per_minute', default: 6000, min: 0, max: 300000 },
  { key: 'registers.custom_max', group: 'registers', unit: 'registers', default: 20, min: 1, max: 100 },
  { key: 'jobs.alert_lookback_hours', group: 'system', unit: 'hours', default: 24, min: 1, max: 168 },
  { key: 'reset.request_per_ip', group: 'sessions', unit: 'attempts', default: 10, min: 1, max: 1000 },
  { key: 'reset.request_per_identifier', group: 'sessions', unit: 'attempts', default: 3, min: 1, max: 100 },
  { key: 'reset.confirm_per_ip', group: 'sessions', unit: 'attempts', default: 20, min: 1, max: 1000 },
  { key: 'reset.window_minutes', group: 'sessions', unit: 'minutes', default: 60, min: 5, max: 1440 },
  { key: 'self.password_change_per_minute', group: 'sessions', unit: 'per_minute', default: 10, min: 1, max: 100 },
  { key: 'self.email_change_per_minute', group: 'sessions', unit: 'per_minute', default: 5, min: 1, max: 100 },
  { key: 'self.phone_change_per_minute', group: 'sessions', unit: 'per_minute', default: 5, min: 1, max: 100 },
  { key: 'self.email_verify_resend_per_minute', group: 'sessions', unit: 'per_minute', default: 3, min: 1, max: 100 },
  { key: 'self.email_verify_per_minute', group: 'sessions', unit: 'per_minute', default: 10, min: 1, max: 100 },
  { key: 'self.two_factor_per_minute', group: 'sessions', unit: 'per_minute', default: 10, min: 1, max: 100 },
  { key: 'reset.link_minutes', group: 'sessions', unit: 'minutes', default: 30, min: 5, max: 1440 },
  { key: 'reset.cooldown_minutes', group: 'sessions', unit: 'minutes', default: 2, min: 1, max: 60 },
  { key: 'outbound.lease_minutes', group: 'rates', unit: 'minutes', default: 2, min: 1, max: 30 },
  { key: 'outbound.retry_first_minutes', group: 'rates', unit: 'minutes', default: 1, min: 1, max: 60 },
  { key: 'outbound.retry_later_minutes', group: 'rates', unit: 'minutes', default: 5, min: 1, max: 1440 },
  { key: 'backup.alert_hours', group: 'rates', unit: 'hours', default: 24, min: 1, max: 168 },
];
export const opsLimits: { stored: Record<string, number>; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { stored: {}, version: 1, updated_at: null, updated_by: null };
export const externalMonitor: { enabled: boolean; url: string; interval_minutes: number; timeout_ms: number } =
  { enabled: false, url: '', interval_minutes: 15, timeout_ms: 5000 };
export const externalMonitorView = () => ({ ...externalMonitor, can_edit: isAdmin() });
export const opsView = () => ({
  items: OPS_CATALOGUE.map((c) => ({ ...c, value: opsLimits.stored[c.key] ?? c.default, is_default: !(c.key in opsLimits.stored) })),
  updated_at: opsLimits.updated_at, updated_by: opsLimits.updated_by, version: opsLimits.version, can_edit: isAdmin(),
});
/** 0.15.829: the training mode banner, in memory, off by default. */
export const training: { on: boolean; text_en: string; text_ar: string; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { on: false, text_en: '', text_ar: '', version: 1, updated_at: null, updated_by: null };
export const trainingView = () => ({ ...training, can_edit: isAdmin() });
/** 0.15.3822: the warehouse lots option, in memory, off by default. The warehouse mock reads it (`whLotsEnabled`). */
export const whLots: { enabled: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } = { enabled: false, version: 1, updated_at: null, updated_by: null };
export const whLotsEnabled = () => whLots.enabled;
export const whLotsView = () => ({ ...whLots, can_edit: isAdmin() });
export const locksView = () => ({ ...locks, can_edit: isAdmin() });
export const sblockView = () => ({ ...sblock, can_edit: isAdmin() });
/** 0.15.899 (N-092): the who-viewed log setting, in memory, everything off by default. */
export const viewLog: { entity_types: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { entity_types: [], version: 1, updated_at: null, updated_by: null };
export const viewLogView = () => ({ entity_types: viewLog.entity_types, allowed_types: ['staff', 'site', 'audit'], updated_at: viewLog.updated_at, updated_by: viewLog.updated_by, version: viewLog.version, can_edit: true });
/** 0.15.893 (N-050): the security pages role allowlist, in memory, empty by default. */
export const secPages: { allowed: string[]; version: number; updated_at: string | null } = { allowed: [], version: 1, updated_at: null };
let secPagesBy: { id: string; display_name: string; employee_id: string | null } | null = null;
export const secPagesView = () => ({
  roles: [
    { id: '11111111-1111-4111-8111-111111111111', code: 'PM', name_en: 'Project Manager', name_ar: 'مدير المشروع', allowed: secPages.allowed.includes('11111111-1111-4111-8111-111111111111') },
    { id: '22222222-2222-4222-8222-222222222222', code: 'MGMT', name_en: 'Management', name_ar: 'الإدارة', allowed: secPages.allowed.includes('22222222-2222-4222-8222-222222222222') },
  ],
  updated_at: secPages.updated_at, updated_by: secPagesBy, version: secPages.version, can_edit: isAdmin(),
});
/** 0.15.901 (migration 0901): the inbound-mail door (off by default) and its review drafts, in memory. */
interface EmailInDraftMock { id: string; received_at: string; message_id: string | null; from: string; to: string; subject: string; body: string; spf: string | null; dkim: string | null;
  status: 'pending' | 'converted' | 'discarded'; review: { at: string; by: { id: string; display_name: string; employee_id: string | null } | null; note: string; record_id: string | null } | null }
export const emailIn: { enabled: boolean; token: string; allowlist: string[]; require_auth_results: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, token: '', allowlist: [], require_auth_results: true, version: 1, updated_at: null, updated_by: null };
export const emailInView = () => ({ enabled: emailIn.enabled, has_token: emailIn.token !== '', allowlist: emailIn.allowlist, require_auth_results: emailIn.require_auth_results,
  updated_at: emailIn.updated_at, updated_by: emailIn.updated_by, version: emailIn.version, can_edit: isAdmin() });
export const emailInDrafts: EmailInDraftMock[] = [
  { id: uid('e1'), received_at: '2026-11-28T09:15:00.000Z', message_id: '<m1@gw>', from: 'site.agent@example.com', to: 'inbound@workspace.example.com',
    subject: 'Pump station access blocked', body: 'The access road to the pump station is closed since Tuesday. The crew cannot reach the site.', spf: 'pass', dkim: 'pass', status: 'pending', review: null },
  { id: uid('e2'), received_at: '2026-11-27T14:02:00.000Z', message_id: '<m2@gw>', from: 'unknown@elsewhere.example', to: 'inbound@workspace.example.com',
    subject: 'Old note', body: 'An old note, already handled.', spf: 'pass', dkim: 'pass', status: 'discarded',
    review: { at: '2026-11-27T15:00:00.000Z', by: { id: uid('9999'), display_name: 'Admin', employee_id: '9999' }, note: 'Handled outside the workspace.', record_id: null } },
];
/** 0.15.193: the download lock categories (templates, uploaded files, generated documents), in memory, all off by default. */
export const dlocks: { templates: boolean; uploaded_files: boolean; generated_documents: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { templates: false, uploaded_files: false, generated_documents: false, version: 1, updated_at: null, updated_by: null };
export const dlocksView = () => ({ ...dlocks, can_edit: isAdmin() });

/** 0.15.191: support access (off by default) and the support grants, kept in memory like the lock keys. A grant is a time-limited delegation. */
export const support: { enabled: boolean; max_hours: number; default_hours: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, max_hours: 72, default_hours: 24, version: 1, updated_at: null, updated_by: null };
export type SupportGrant = { id: string; to: { id: string; display_name: string; employee_id: string | null }; from: { id: string; display_name: string; employee_id: string | null }; rights: string[]; valid_from: string; valid_to: string; revoked: boolean; revoked_at: string | null; reason: string };
export const supportGrants: SupportGrant[] = [];
export const SUPPORT_RIGHTS = ['templates.edit', 'fields.edit', 'documents.edit', 'warehouse.items.edit'];
/** 0.15.730: guest access (off by default) and the guests, kept in memory. A guest is a view-only account with an end date. */
export const guestCfg: { enabled: boolean; max_days: number; default_days: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, max_days: 30, default_days: 7, version: 1, updated_at: null, updated_by: null };
export type GuestRow = { user_id: string; display_name: string; email: string; note: string | null; expires_at: string; created_at: string; ended_at: string | null; end_reason: string | null; regions: number[]; modules: string[] };
export const guestRows: GuestRow[] = [];
export const GUEST_MODULES = ['sites', 'dashboard', 'reports', 'procurement', 'contractors', 'rf_design', 'acquisition', 'gecol', 'hlc', 'permits_hse', 'warehouse', 'quality', 'issues', 'risks', 'change_control', 'readiness', 'as_built', 'meetings'];
export const guestView = () => ({ ...guestCfg, modules: GUEST_MODULES, can_edit: true });
/** 12708: contractors/vendors external gateway (off by default, MFA always required), kept in memory. */
export const extGatewayCfg: { enabled: boolean; invite_ttl_hours: number; default_assignment_days: number; max_assignment_days: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, invite_ttl_hours: 48, default_assignment_days: 90, max_assignment_days: 365, version: 1, updated_at: null, updated_by: null };
export const extGatewayView = () => ({ ...extGatewayCfg, require_mfa: true, can_edit: true });
export const guestDto = (g: GuestRow) => ({ ...g, created_by: null, state: g.ended_at ? 'ended' : new Date(g.expires_at) <= new Date() ? 'expired' : 'active' });
export const newDeviceView = () => ({ enabled: newDeviceState.enabled, code_minutes: newDeviceState.code_minutes, include_admins: newDeviceState.include_admins, mail_ready: true, updated_at: newDeviceState.updated_at, updated_by: newDeviceState.updated_by, version: newDeviceState.version, can_edit: true });
export const passkeyView = () => ({ enabled: passkeyState.enabled, ready: passkeyState.ready, updated_at: passkeyState.updated_at, updated_by: passkeyState.updated_by, version: passkeyState.version, can_edit: true });
export const supportView = () => ({ ...support, modules: ['templates', 'fields', 'lists', 'document_types', 'warehouse_items'], can_edit: true });
export const supportDto = (g: SupportGrant) => ({
  id: g.id, from_user: g.from, to_user: g.to, target_kind: 'user', target: { kind: 'user', id: g.to.id, label: g.to.display_name }, scope: 'partial', rights: g.rights, region_codes: [], module_codes: [],
  allow_redelegate: false, valid_from: g.valid_from, valid_to: g.valid_to, state: g.revoked ? 'revoked' : new Date(g.valid_to) <= new Date() ? 'expired' : 'active', reason: g.reason, revoked_at: g.revoked_at,
});
export const FIN_ROLES = [
  { code: 'PM', name_en: 'Project Manager', name_ar: 'مدير المشروع' },
  { code: 'FIN_OFFICER', name_en: 'Finance Officer', name_ar: 'مسؤول المالية' },
  { code: 'MANAGEMENT', name_en: 'Management', name_ar: 'الإدارة' },
];
export const finReaders: { enabled: boolean; role_codes: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, role_codes: ['FIN_OFFICER', 'PM'], version: 1, updated_at: null, updated_by: null };
export const financeReadersView = () => ({ ...finReaders, roles: FIN_ROLES, can_edit: isAdmin() });
// 0920: the product name (setting ui.product_name): the default until an admin edits it
const DEFAULT_PRODUCT_NAME = DEFAULT_DISPLAY_NAME;
export const productName: { name: string; version: number } = { name: DEFAULT_PRODUCT_NAME, version: 1 };
export const productNameView = () => ({ name: productName.name, is_default: productName.name === DEFAULT_PRODUCT_NAME, version: productName.version });
export const identityView = () => ({ ...identity(), brands: [...BRANDS], can_edit: isAdmin() });
// 10860: Client Setup (client branding + trial period), off by default, in-memory like the product name above.
export const clientBranding = { enabled: false, client_name: '', short_name: '', primary_color: '', accent_color: '', font_family: 'default', default_theme: 'user', show_on_login: true, show_in_app: true, show_in_reports: true, show_in_emails: true, footer_text: '', support_email: '', website: '', version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
export const clientTrial = { enabled: false, duration_days: 30, started_at: null as string | null, demo_data: 'none', demo_seeded_at: null as string | null, show_banner: true, banner_text: '', warn_days: 7, expiry_behaviour: 'notify_only', visible_to: 'all', version: 1, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null };
export const trialDerived = () => {
  if (!clientTrial.enabled) return { status: 'disabled', ends_at: null, days_remaining: null };
  if (!clientTrial.started_at) return { status: 'not_started', ends_at: null, days_remaining: null };
  const ends = new Date(new Date(clientTrial.started_at).getTime() + clientTrial.duration_days * 86400000);
  const days = Math.ceil((ends.getTime() - Date.now()) / 86400000);
  if (days <= 0) return { status: 'expired', ends_at: ends.toISOString(), days_remaining: 0 };
  return { status: days <= clientTrial.warn_days ? 'expiring' : 'active', ends_at: ends.toISOString(), days_remaining: days };
};
export const clientSetupView = () => ({
  branding: { ...clientBranding, logo: identity().logo ?? null },
  trial: { ...clientTrial, ...trialDerived() },
  can_edit: isAdmin(),
});

// 12230: standard system footer. The internal code identifier/year are derived, never stored in the mock state.
export const FOOTER_KEYS = ['terms', 'privacy', 'security', 'support', 'documentation', 'status', 'cookies', 'do_not_share'] as const;
const footerLink = () => ({ visible: true, url: '', title_en: '', title_ar: '', body_en: '', body_ar: '' });
export const systemFooter = {
  responsible_entity_en: '', responsible_entity_ar: '', contact_email: '', contact_url: '',
  jurisdiction_en: '', jurisdiction_ar: '', effective_date: '',
  show_on_login: true, show_in_settings: true, show_in_reports: true,
  links: Object.fromEntries(FOOTER_KEYS.map((k) => [k, footerLink()])) as Record<string, ReturnType<typeof footerLink>>,
  version: 1, updated_at: null as string | null,
  updated_by: null as { id: string; display_name: string; employee_id: string | null } | null,
};
export const systemFooterView = (publicOnly = false) => ({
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
export const CARD_FIELDS = CARD_KEYS;
export const loginPageView = () => ({ ...loginPage(), bg_slots: loginBgSlots(), server_version: '0.15.12230', can_edit: isAdmin() });
export const NL = () => (C().navLayout ??= initCfg().navLayout);
export const navView = () => {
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
export const IM = () => (C().imports ??= initCfg().imports);
export const TN = { enabled: true, days: 14, version: 1, updated_at: null as string | null };
export const tplNoticeView = () => ({ enabled: TN.enabled, days: TN.days, default_days: 14, min: 1, max: 365, updated_at: TN.updated_at, updated_by: null, version: TN.version, can_edit: viewer()?.key === 'admin' || !!viewer()?.nav.includes('settings') });
export const importsView = () => {
  const c = IM();
  return { async_rows: c.async_rows, default_async_rows: 50, min: 10, max: 500, updated_at: c.updated_at, updated_by: c.updated_by ? ref(c.updated_by) : null, version: c.version, can_edit: isAdmin() };
};
/** D49 part 3 (0.15.322): imports.upload_policy. */
export const MERGE = { templates_owner: false, version: 1, updated_at: null as string | null };
export const mergeView = () => ({ templates_owner: MERGE.templates_owner, default: false, updated_at: MERGE.updated_at, updated_by: null, version: MERGE.version, can_edit: isAdmin(), can_merge: isAdmin() });
export const MATCH = { auto: 90, review: 60, gap: 10, version: 1, updated_at: null as string | null };
// 10910: Excel security settings (defaults mirror imports/excel-security.ts)
export const EXCEL_SEC = {
  enabled: true, require_signed_template: true, allow_legacy_unsigned: false,
  accept_compatible_versions: true, compatible_version_lag: 5,
  max_file_bytes: 5242880, max_uncompressed_bytes: 41943040, max_entries: 500, max_sheets: 128,
  max_rows_per_sheet: 100000, max_columns_per_sheet: 512, max_cell_chars: 32767, max_cells_total: 2000000,
  worker_enabled: true, worker_timeout_ms: 15000, worker_cpu_ms: 10000, worker_memory_mb: 256, worker_rss_mb: 512, worker_max_concurrent: 2, worker_queue_max: 32, worker_queue_timeout_ms: 15000,
  virus_scan_required: true, scan_failure: 'fail_closed' as 'fail_closed' | 'fail_open',
  rate_limit_per_minute: 10, download_rate_limit_per_minute: 10, retention_days: 30, audit_rejections: true, audit_acceptances: true,
  version: 1, updated_at: null as string | null,
};
export const excelSecView = () => ({ ...EXCEL_SEC, updated_by: null, can_edit: isAdmin() });
export const matchView = () => ({ auto: MATCH.auto, review: MATCH.review, gap: MATCH.gap, defaults: { auto: 90, review: 60, gap: 10 }, updated_at: MATCH.updated_at, updated_by: null, version: MATCH.version, can_edit: isAdmin() });
export const policyView = () => {
  const c = IM();
  return { policy: c.upload_policy ?? 'enforce', default_policy: 'enforce', policies: ['enforce', 'accept_incomplete'], updated_at: c.policy_updated_at ?? null,
    updated_by: c.policy_updated_by ? ref(c.policy_updated_by) : null, version: c.policy_version ?? 1, can_edit: isAdmin() };
};
export const confirmation = () => {
  const c = CC(), h = C().holidays, y = Number(TODAY.slice(0, 4));
  const blockers = [y, y + 1].flatMap((yr): { code: 'no_holidays' | 'tentative_remaining'; year: number; count: number }[] => {
    const rows = h.filter((x) => x.date.startsWith(String(yr)));
    return !rows.length ? [{ code: 'no_holidays', year: yr, count: 0 }] : rows.some((x) => x.tentative) ? [{ code: 'tentative_remaining', year: yr, count: rows.filter((x) => x.tentative).length }] : [];
  });
  return { confirmed: c.confirmed, confirmed_at: c.confirmed ? c.at : null, confirmed_by: c.confirmed && c.by ? ref(c.by) : null, version: c.version, can_edit: isAdmin(), blockers };
};
export const summary = () => {
  const h = C().holidays, tent = h.filter((x) => x.tentative && x.date >= TODAY).sort((a, b) => a.date.localeCompare(b.date));
  return { tentative_count: h.filter((x) => x.tentative).length, next_tentative_date: tent[0]?.date ?? null, tentative_reminder_due: !!tent[0] && day(tent[0].date) - day(TODAY) <= 14 * 864e5, next_year: 2027, next_year_table_empty: !h.some((x) => x.date.startsWith('2027')),
    // contract 0.12.0 (Q4, D4b): the official calendar is pending owner data; tentative dates count now
    official_calendar_pending: !CC().confirmed, tentative_counted: true,
    official_confirmed_at: CC().confirmed ? CC().at : null, official_confirmed_by: CC().confirmed && CC().by ? ref(CC().by!) : null };
};
export const changed = (holiday: Holiday) => HttpResponse.json({ holiday, affected_open_tasks: 12, recalculation_job_id: null });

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
    { code: 'site_health', label_en: 'Site health: one colour per site', label_ar: 'صحة المواقع: لون لكل موقع' },
    { code: 'regions', label_en: 'Regions', label_ar: 'المناطق' },
    { code: 'ps_detail', label_en: 'Project Status detail: activities A1..A8 with their items', label_ar: 'تفصيل حالة المشروع: الأنشطة A1..A8 وبنودها' },
    { code: 'region_health', label_en: 'Region health', label_ar: 'صحة المناطق' },
    { code: 'ops_procurement', label_en: 'Procurement and materials', label_ar: 'المشتريات والمواد' },
    { code: 'pinned_views', label_en: 'Pinned views', label_ar: 'العروض المثبتة' },
    { code: 'pinned_cards', label_en: 'Pinned cards', label_ar: 'البطاقات المثبتة' },
    { code: 'warehouse_stock', label_en: 'Warehouse stock: received, issued, returned, on hand and available per item group', label_ar: 'مخزون المستودع: المستلم والمصروف والمرتجع والمتوفر لكل مجموعة أصناف' },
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
export type CwItem = { code: string; name_en: string; name_ar?: string; register_key: string; filter?: unknown; measure: string; date_from?: string | null; date_to?: string | null; chart?: string };
let cwState = { version: 0, items: [] as CwItem[], updated_at: null as string | null, updated_by: null as null };
export const customWidgetItems = (): CwItem[] => cwState.items;
export const dashView = () => ({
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
export const snapView = () => ({ ...snapState });
let tabState = { version: 0, cw: ['A2', 'A4'], te: ['A5', 'A6', 'A7'], updated_at: null as string | null, updated_by: null as null };
export const tabView = () => ({ ...tabState });
/** The site-complexity weighting switch (contract 0.15.4682): on until saved off. */
let cxState = { version: 0, enabled: true, min_coefficient: 0.25, max_coefficient: 4, updated_at: null as string | null, updated_by: null as null };
export const cxView = () => ({ ...cxState });
/** The colours of the progress figures (contract 0.15.432): nothing enabled until saved, the suggested numbers shown. */
export const RAG_CAT = [
  { code: 'spi', label_en: 'Progress vs plan index (SPI)', label_ar: 'مؤشر التقدم مقابل الخطة (SPI)', unit: 'index', min: 0, max: 5, default_green: 0.95, default_amber: 0.85 },
  { code: 'progress_gap', label_en: 'Progress against plan (points)', label_ar: 'التقدم مقابل الخطة (نقاط)', unit: 'points', min: -100, max: 100, default_green: -2, default_amber: -5 },
  { code: 'velocity', label_en: 'Weekly velocity (points per week)', label_ar: 'السرعة الأسبوعية (نقاط في الأسبوع)', unit: 'points_per_week', min: -100, max: 100, default_green: 1.5, default_amber: 0.75 },
];
let ragState: { version: number; saved: Record<string, { enabled: boolean; green: number; amber: number }>; updated_at: string | null } = { version: 0, saved: {}, updated_at: null };
// Multi Project (0.15.7226): the switch set, the directory and the own default project. Off by default.
let multiProject = { enabled: false, picker_after_login: false, switcher_visible: false, default_project_code: 'program', allow_cross_project_links: false, portfolio_readonly: false, isolation: false, version: 0, updated_at: null as string | null };
export const mpProjects = [
  { id: '00000000-0000-0000-0000-0000000000aa', code: 'program', name_en: 'Program', name_ar: 'البرنامج', is_active: true, is_member: true, is_default: true, site_count: 12 },
  { id: '00000000-0000-0000-0000-0000000000ab', code: 'north', name_en: 'North', name_ar: 'الشمال', is_active: true, is_member: true, is_default: false, site_count: 4 },
];
export const mpView = () => ({ ...multiProject, updated_by: null });
export const mpDirectory = () => ({
  settings: { ...multiProject },
  current_project_code: multiProject.default_project_code,
  projects: mpProjects.map((p) => ({ ...p, is_default: p.code === multiProject.default_project_code })),
});
// N-133 (0.15.2003): the portfolio rollup switch and its figures.
let portfolioState: { enabled: boolean; version: number; updated_at: string | null; updated_by: null } = { enabled: false, version: 0, updated_at: null, updated_by: null };
export const ragView = () => ({
  items: RAG_CAT.map((c) => ({ ...c, enabled: ragState.saved[c.code]?.enabled ?? false, green: ragState.saved[c.code]?.green ?? c.default_green, amber: ragState.saved[c.code]?.amber ?? c.default_amber })),
  version: ragState.version, updated_at: ragState.updated_at, updated_by: null,
});
/** ENG-19 (contract 0.15.4918): the one thresholds store. The catalogue mirrors migration 4918 (the kpi contexts derive from the F20 catalogue). */
export const RAG2_CAT = [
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
export const rag2View = () => ({
  items: RAG2_CAT.map((c) => ({ ...c, enabled: rag2State.saved[c.code]?.enabled ?? false, green: rag2State.saved[c.code]?.green ?? c.default_green, amber: rag2State.saved[c.code]?.amber ?? c.default_amber })),
  version: rag2State.version, updated_at: rag2State.updated_at, updated_by: null,
});
/** The number of weeks the dashboard forecast averages (contract 0.15.431): the setting dashboard.forecast_window_weeks, default 4, version 0 until the first save. */
let fcState = { version: 0, weeks: 4, updated_at: null as string | null, updated_by: null as null };
export const fcView = () => ({ ...fcState });
/** The default warranty months by contractor and scope (contract 0.15.1366, GR-4): the setting warranty.default_months, empty until the first save. */
export type WdmRow = { contractor: string | null; scope: string | null; months: number };
let wdmState = { version: 0, rows: [] as WdmRow[], updated_at: null as string | null, updated_by: null as null };
/** The weather overlay (contract 0.15.2770, N-136): the setting weather.config, OFF until an admin saves it. */
export type WxCfg = { enabled: boolean; provider: 'open_meteo' | 'met_no'; days: number; refresh_minutes: number; rain_mm: number; wind_kmh: number; heat_c: number };
let wxState: WxCfg & { version: number; updated_at: string | null; updated_by: null } = { enabled: false, provider: 'open_meteo', days: 3, refresh_minutes: 180, rain_mm: 10, wind_kmh: 40, heat_c: 42, version: 0, updated_at: null, updated_by: null };
/** A forecast for the mock sites: every seventh site has a rainy and windy second day, every eleventh a hot first day, the rest is fair. */
export const wxDays = (i: number) => Array.from({ length: wxState.days }, (_, k) => {
  const d = new Date(`${tripoliToday()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + k);
  const rainy = i % 7 === 0 && k === 1, hot = i % 11 === 0 && k === 0;
  return { date: d.toISOString().slice(0, 10), cond: rainy ? 'rain' : hot ? 'clear' : k % 2 ? 'partly' : 'clear', tmax: hot ? 44 : 24 + (i % 5), tmin: 14 + (i % 4), rain_mm: rainy ? 18.5 : 0, rain_prob: wxState.provider === 'met_no' ? null : rainy ? 85 : 5, wind_kmh: rainy ? 52 : 14 + (i % 9), gust_kmh: rainy ? 70 : 22 };
});
/** The health index bands (contract 0.15.435): the setting dashboard.health_bands, default 85 and 70, version 0 until the first save. */
/** The method of the dashboard forecast (contract 0.15.474): the setting dashboard.forecast_method, default mean, version 0 until the first save. */
let csState = { version: 0, source: 'snapshots', updated_at: null as string | null, updated_by: null as null };
export const csView = () => ({ ...csState });
/** N-140 Ask (migration 3210, contract 0.15.3210): off by default; the door needs If-Match and a reason, like the API. */
let askState = { version: 0, enabled: false, tier: 'deterministic' as 'deterministic' | 'local_model', audit_all: true, confirm_query: true, max_question_chars: 2000, daily_questions_per_user: 100, require_citations: true, answer_language: 'auto' as 'auto' | 'ar' | 'en', extensions: { multi_step: { enabled: false, max_steps: 5, pause_after_steps: 0, require_confirm_before_write: true }, compare: { enabled: false, max_items: 4, allow_export: true, delta_threshold_pct: 0 }, report_from_chat: { enabled: false, formats: ['markdown'] as ('markdown' | 'text')[] }, convert: { enabled: false, targets: ['task', 'issue', 'decision'] as ('task' | 'issue' | 'decision')[], duplicate_check: true, default_due_days: 7 }, glossary: { enabled: false, version: 1, custom_terms: [] as { term: string; ar: string; en: string; synonyms?: string[] }[] }, save_share: { enabled: false, allow_share: false, allow_external_share: false, retention_days: 90, share_expiry_days: 30, max_shares_per_chat: 20 }, research: { enabled: false, max_subquestions: 5, require_sources: true, allow_external: false, max_sources: 20 }, writing: { enabled: false, modes: ['draft', 'rewrite', 'summarize', 'translate'] as ('draft' | 'rewrite' | 'summarize' | 'translate')[], max_chars: 20000 }, voice: { enabled: false, input: true, output: true } }, experience: { header: true, command_palette: true, contextual: true, connect: true, reports: true, records: true, tables: true, centres: true, mobile_entry: true, quick_actions: true, feedback: true, visibility: { show: true, position: 'header_end' as const, size: 'md' as const, shortcut: 'ctrl+shift+k' as const, excluded_surfaces: [] as string[] } }, updated_at: null as string | null };
export const askPublic = () => ({ enabled: askState.enabled, tier: askState.tier, confirm_query: askState.confirm_query, max_question_chars: askState.max_question_chars, daily_questions_per_user: askState.daily_questions_per_user, require_citations: askState.require_citations, answer_language: askState.answer_language, extensions: askState.extensions, experience: askState.experience });
export const askView = () => ({ ...askPublic(), audit_all: askState.audit_all, updated_at: askState.updated_at, updated_by: null, version: askState.version, can_edit: isAdmin() });
let fmState = { version: 0, method: 'mean', updated_at: null as string | null, updated_by: null as null };
export const fmView = () => ({ ...fmState });
/** The portfolio rollup (PMO-01, reusing the portfolio layer of #1938/#1945/#2488/#3488/#3096): the setting dashboard.portfolio, off until an admin saves it on; the rollup is the two demo projects below, whose best/worst sites are real mock site codes (TR101, BG105, TR108, TR115). */
export const portfolioSettingsView = () => ({ ...portfolioState });
/** Exception-first settings (dashboard.portfolio_exceptions): same audited pattern as dashboard.portfolio — admin PUT, reason, If-Match version, updated_at/updated_by. Defaults match PMO_EXCEPTION_DEFAULTS in api/pmo.ts. */
let exceptionState = { enabled: false, spi_threshold: 0.9, lag_pp_threshold: 10, site_lag_pp_threshold: 25, decision_window_days: 7, max_items: 10, ordering: 'severity' as 'severity' | 'next_date' | 'lag', include_regions: true, include_unassigned: true, freshness_warn_days: 7, perf_p95_budget_ms: 300, version: 0, updated_at: null as string | null, updated_by: null as null };
export const exceptionSettingsView = () => ({ ...exceptionState });
// Portfolio insight (10947): off by default; data doors answer 404 not_found while off, like the database gate.
let insightState = { settings: { enabled: false, benchmark_min_sample: 3, capability_target_maturity: 3, coverage_default_radius_km: 5, engagement_overdue_days: 7, contractor360_min_sample: 3, notify_admins: true }, version: 0, updated_at: null as string | null };
export const insightView = () => ({ settings: { ...insightState.settings }, version: insightState.version, updated_at: insightState.updated_at });
export const insightGate = () => (insightState.settings.enabled ? null : problem(404, 'not_found', 'Portfolio insight is off.'));
export const PMO_ROLLUP = {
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
export const PMO_PORTFOLIOS_ROLLUP = {
  ref_date: '2026-11-19',
  portfolios: [
    { portfolio: { id: '00000000-0000-0000-0000-0000000000ac', code: 'prog-portfolio', name_en: 'Programme portfolio', name_ar: 'محفظة البرنامج' }, sites: 12, progress_pct: 55.2, planned_pct: 60.1, spi: 0.918, rag: 'amber' as const, projects: [PMO_ROLLUP.projects[0]], best_project: { code: 'program', progress_pct: 55.2 }, worst_project: { code: 'program', progress_pct: 55.2 } },
  ],
  unassigned: { sites: 4, progress_pct: 41.0, planned_pct: 55.0, spi: 0.745, projects: [PMO_ROLLUP.projects[1]] },
};
let bandsState = { version: 0, green: 85, amber: 70, updated_at: null as string | null, updated_by: null as null };
export const bandsView = () => ({ ...bandsState });
let shwState = { version: 0, tasks: 40, docs: 20, snags: 25, delay: 15, updated_at: null as string | null, updated_by: null as null };
/** Outbound notifications (contract 0.15.475): the switch is OFF by default, no destination, version 0 until the first save. */
type InSrc = import('@/api/inbound').InboundSource;
let inState = { sources: [{ id: 'src-1', code: 'incoming-invoices', label: 'Incoming invoices', register_key: 'issues', record_type: null, site_id: null, field_map: [], enabled: false, dry_run: true, daily_cap: 200, rate_per_min: 60, ip_allowlist: [], pull_url: null, pull_interval_min: 60, pull_last_at: null, pull_token: false, archived: false, mode: 'create_draft', match_field: null, pending_proposals: 0, link_id: null, match_mode: 'create', match_key: null, ops_enabled: false, rev: 1, keys: [], today: { accepted: 0, dry_run: 0, rejected: 0, retry: 0 } }] as InSrc[] };
export const inView = () => ({ sources: inState.sources });
export type ObDest = { id: string; kind: string; format: 'signed' | 'slack' | 'teams'; label: string; target: string; has_secret: boolean; events: string[]; registers: string[]; active: boolean; archived_at: string | null; updated_at: string; queued: number; dead: number };
let obState = { version: 0, enabled: false, destinations: [] as ObDest[] };
export const obView = () => ({ enabled: obState.enabled, locked: false, version: obState.version, event_kinds: ['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved', 'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted', 'bi_dataset_changed', 'approval_due', 'sla_escalation', 'record_rejected', 'gate_passed', 'record_cancelled', 'sla_not_started', 'sla_missing_attachment', 'sla_near_max', 'sla_exceeded', 'sla_record_breach', 'sla_record_warning', 'sla_record_overdue', 'sla_task_warning', 'sla_task_overdue', 'due_date', 'due_date_overdue', 'due_date_escalation', 'expiry_radar', 'team_safety_cert', 'alert_rule', 'snag_raised', 'snag_closed', 'risk_raised', 'risk_changed', 'attendance_punched'], register_keys: ['issues', 'risks', 'permits'], destinations: obState.destinations });
type ObChannel = { channel: string; enabled: boolean; provider: 'default' | 'custom'; definition?: Record<string, unknown>; sender: string; has_key: boolean; to_recipient: boolean; templates: Record<string, string>; max_attempts: number; backoff_minutes: number[]; version: number; updated_at: string; queued: number; held: number; sent_24h: number; dead_24h: number; last_error: string | null };
const chInit = (): ObChannel[] => (['whatsapp', 'sms', 'telegram', 'mock'] as const).map((channel) => ({ channel, enabled: false, provider: 'default', sender: '', has_key: false, to_recipient: false, templates: {}, max_attempts: 3, backoff_minutes: [1, 5, 30], version: 1, updated_at: '2026-12-01T09:00:00Z', queued: 0, held: 0, sent_24h: 0, dead_24h: 0, last_error: null }));
let chState = chInit();
/** The channels the organisation sends to the recipient on (the person's own phone): on, with the switch on. Read by the personal notification mock. */
export const outboundRecipientChannels = (): ('whatsapp' | 'sms')[] => chState.filter((c) => c.enabled && c.to_recipient && (c.channel === 'whatsapp' || c.channel === 'sms')).map((c) => c.channel as 'whatsapp' | 'sms');
export const chView = () => ({ master_enabled: obState.enabled, locked: false, channels: chState });

/** Goals (contract 0.15.160): the list in memory; the progress is a fixed demo count against each goal. */
const GOALS_CATALOGUE = {
  metrics: [{ code: 'MS1', label_en: 'Site acceptance', label_ar: 'قبول الموقع' }, { code: 'MS6', label_en: 'On-Air', label_ar: 'الربط On-Air' }],
  regions: [{ id: 1, code: 'R1', name_en: 'Region 1', name_ar: 'منطقة 1' }, { id: 5, code: 'R5', name_en: 'Region 5', name_ar: 'منطقة 5' }],
  periods: ['month', 'quarter', 'year'],
};
export type MockGoal = { id: string; name_en: string; name_ar?: string | null; metric: string; region_id?: number | null; period: 'month' | 'quarter' | 'year'; target: number; active?: boolean };
let goalsState = { version: 0, goals: [] as MockGoal[], updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string } };
export const goalsView = () => ({ ...goalsState, catalogue: GOALS_CATALOGUE });
export const goalsProgress = () => goalsState.goals.filter((g) => g.active !== false).map((g) => {
  const actual = Math.min(g.target, 3), percent = Math.round((1000 * actual) / g.target) / 10;
  return { id: g.id, name_en: g.name_en, name_ar: g.name_ar ?? null, metric: g.metric, region_id: g.region_id ?? null, period: g.period, period_start: '2026-11-01', period_end: '2026-11-30', target: g.target, actual, percent, expected_percent: 90, status: (percent >= 100 ? 'achieved' : percent >= 90 ? 'on_track' : percent >= 75 ? 'at_risk' : 'behind') as 'achieved' | 'on_track' | 'at_risk' | 'behind' };
});

/** GET /settings/sla-tasks and PUT /settings/sla-tasks/:task/no-sla (contract 0.15.85): demo tasks, one per status, one in the open draft. */
type MockSlaTask = { task_code: string; name_en: string; name_ar: string | null; stage_code: string; workflow_version: number; in_draft: boolean; mode: 'set' | 'none' | 'undecided'; none_reason: string | null; min_working_days: number | null; max_working_days: number | null; start_event: string | null; unit: string | null };
export const SLA_TASKS: MockSlaTask[] = [
  { task_code: 'A1', name_en: 'Site survey', name_ar: null, stage_code: 'MS1', workflow_version: 1, in_draft: false, mode: 'set', none_reason: null, min_working_days: 2, max_working_days: 4, start_event: 'PRED', unit: 'working' },
  { task_code: 'A2', name_en: 'TSSR approval', name_ar: null, stage_code: 'MS1', workflow_version: 1, in_draft: false, mode: 'undecided', none_reason: null, min_working_days: null, max_working_days: null, start_event: null, unit: null },
  { task_code: 'B1', name_en: 'Information step', name_ar: null, stage_code: 'MS2', workflow_version: 1, in_draft: false, mode: 'none', none_reason: 'Information only', min_working_days: null, max_working_days: null, start_event: null, unit: null },
  { task_code: 'NEW9', name_en: 'Draft task', name_ar: null, stage_code: 'MS2', workflow_version: 2, in_draft: true, mode: 'undecided', none_reason: null, min_working_days: null, max_working_days: null, start_event: null, unit: null },
];
export const slaCounts = () => ({ total: SLA_TASKS.length, set: SLA_TASKS.filter((x) => x.mode === 'set').length, none: SLA_TASKS.filter((x) => x.mode === 'none').length, undecided: SLA_TASKS.filter((x) => x.mode === 'undecided').length, in_draft: SLA_TASKS.filter((x) => x.in_draft).length });

/** GET/PUT/POST /recycle-bin (contract 0.15.98): demo voided records. */
export const BIN = {
  retention_days: 90, version: 1,
  items: [
    { id: '00000000-0000-4000-8000-0000000000a1', register_key: 'procurement', register_name_en: 'Procurement', register_name_ar: null, label: 'GN-0012 / Procurement v1', site_id: null, site_code: 'GN-0012', version: 4, version_no: 1, voided_at: '2026-11-20T09:00:00.000Z', voided_by: null, voided_by_name: 'Demo Admin', void_reason: 'Entered on the wrong site', restorable_until: '2027-02-18T09:00:00.000Z', blocked: null as string | null },
    { id: '00000000-0000-4000-8000-0000000000a2', register_key: 'gecol', register_name_en: 'GECOL', register_name_ar: null, label: 'GN-0031 / GECOL v1', site_id: null, site_code: 'GN-0031', version: 3, version_no: 1, voided_at: '2026-11-22T09:00:00.000Z', voided_by: null, voided_by_name: 'Demo Admin', void_reason: 'Duplicate', restorable_until: '2027-02-20T09:00:00.000Z', blocked: 'site_slot_taken' },
  ],
};

/** GET /matrix/coverage (contract 0.15.94): demo numbers only. */
export const MATRIX_COVERAGE = {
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
export type MockPm = { id: string; name_en: string; name_ar?: string | null; register_key: string; site_id?: string | null; record_type?: string | null; data: Record<string, unknown>; every: number; unit: 'week' | 'month'; next_due: string; active?: boolean; last_generated_at?: string; last_record_id?: string };
let pmState = { version: 0, schedules: [] as MockPm[], updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string } };
const PM_CATALOGUE = { registers: [{ key: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات', site_scoped: false }], units: ['week', 'month'] };
export const pmView = () => ({ ...pmState, today: tripoliToday(), catalogue: PM_CATALOGUE });

export const DR = { default: 'first' as 'first' | 'last', registers: {} as Record<string, 'first' | 'last'>, version: 1, updated_at: null as string | null };
export const dupRowsView = () => ({ default: DR.default, registers: DR.registers, updated_at: DR.updated_at, updated_by: null, version: DR.version, can_edit: viewer()?.key === 'admin' || !!viewer()?.nav.includes('settings') });
/** 0.15.731: API tokens (off by default) and the tokens, kept in memory. A token is read-only with an end date; the secret is shown once. */
export const tokCfg: { enabled: boolean; max_days: number; max_per_user: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, max_days: 90, max_per_user: 5, version: 1, updated_at: null, updated_by: null };
export const TOKEN_SCOPES = ['sites:read', 'registers:read', 'dashboard:read', 'reports:read', 'warehouse:read', 'as_built:read'];
export type TokRow = { id: string; owner_id: string; name: string; prefix: string; scopes: string[]; expires_at: string; created_at: string; last_used_at: string | null; revoked_at: string | null; revoke_reason: string | null };
export const tokRows: TokRow[] = [];
export const tokView = () => ({ ...tokCfg, scopes: TOKEN_SCOPES, can_edit: true });
export const tokDto = (k: TokRow) => ({ id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, expires_at: k.expires_at, created_at: k.created_at, last_used_at: k.last_used_at, revoked_at: k.revoked_at,
  revoke_reason: k.revoke_reason, owner: { id: k.owner_id, display_name: viewer()?.name ?? '', employee_id: viewer()?.employee_id ?? null }, state: k.revoked_at ? 'revoked' : new Date(k.expires_at) <= new Date() ? 'expired' : 'active' });
/** Migration 1701: the BI feed (off by default). The setting is System-Admin-only; only a named owner may list the datasets while the feed is on. Kept in db().cfg so resetDb clears it. */
interface BiCfg { enabled: boolean; row_cap: number; daily_calls: number; owner_ids: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }
export const BI = (): BiCfg => { const c = C() as ReturnType<typeof C> & { biFeed?: BiCfg }; return (c.biFeed ??= { enabled: false, row_cap: 1000, daily_calls: 0, owner_ids: [], version: 1, updated_at: null, updated_by: null }); };
export const BI_DATASETS = [
  { key: 'reports.weekly_status', group: 'reports', title_en: 'Weekly status', title_ar: 'الحالة الأسبوعية' },
  { key: 'reports.contractor_performance', group: 'reports', title_en: 'Contractor performance', title_ar: 'أداء المقاولين' },
];
// ------------------------------------------------------------------ migration 1843: the masking list
export interface MaskedField { field: string; scope: 'ai' | 'feed' | 'both'; note_en: string; note_ar: string }
interface MaskCfg { fields: MaskedField[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }
const MASK_SEED: MaskedField[] = [
  { field: 'national_id', scope: 'both', note_en: 'National id number', note_ar: 'الرقم الوطني' },
  { field: 'phone', scope: 'both', note_en: 'Phone number', note_ar: 'رقم الهاتف' },
  { field: 'email', scope: 'both', note_en: 'Email address', note_ar: 'البريد الإلكتروني' },
];
export const MASK = (): MaskCfg => { const c = C() as ReturnType<typeof C> & { maskedFields?: MaskCfg }; return (c.maskedFields ??= { fields: MASK_SEED.map((f) => ({ ...f })), version: 1, updated_at: null, updated_by: null }); };
export const maskView = () => ({ ...MASK(), can_edit: isAdmin() });

interface BiOdataCfg { datasets: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }
export const BIO = (): BiOdataCfg => { const c = C() as ReturnType<typeof C> & { biOdata?: BiOdataCfg }; return (c.biOdata ??= { datasets: [], version: 1, updated_at: null, updated_by: null }); };
export const biOdataView = () => ({ ...BIO(), can_edit: isAdmin() });
export const biView = () => ({ ...BI(), owners: BI().owner_ids.map((id) => { const s = STAFF.find((x) => uid(x.employee_id) === id); return s ? staffRef(s) : { id, display_name: id, employee_id: null }; }), can_edit: isAdmin() });

// N-062 (0833): the switch of comment replies and field comments (on by default); handlers.sites.ts and handlers.x.ts read it through commentThreadsOn()
// N-062 (0833): the switch of comment replies and field comments (on by default), kept in commentThreads.ts for the comment handlers

// Report2 F5/F6/F7 coverage mock: badges, SQL-only keys and backend doors without UI.
export const coverageDoors = [
  { door: 'delivery_retry', kind: 'sql', ui_route: null, label_en: 'Delivery retry', label_ar: 'إعادة محاولة التسليم' },
  { door: 'automation_health_json', kind: 'sql', ui_route: '/settings/data/health', label_en: 'Automation health', label_ar: 'صحة الأتمتة' },
];
export const coverageView = () => ({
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
export type MpaReq = { id: string; card_key: string; action: string; release_id: string | null; requested_by: string; requester_name: string; note: string | null; status: string; created_at: string; expires_at: string; decided_by: string | null; decider_name: string | null; decided_at: string | null; decision_reason: string | null; applied_by: string | null; applier_name: string | null; applied_at: string | null; row_version: number };
export type MpaRel = { id: string; card_key: string; version: string; fingerprint: string | null; compat_min: string | null; compat_max: string | null; changelog_en: string | null; changelog_ar: string | null; scan_status: string; scan_result: string | null; scanned_at: string | null; depends_on: string[]; conflicts: string[]; enabled: boolean; released_by_name: string | null; released_at: string; row_version: number };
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
export const mpaCompat = (r: MpaRel): string[] => {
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
export const mpaRelView = (r: MpaRel) => { const why = mpaCompat(r); return { ...r, compatible: why.length === 0, compat_reasons: why }; };
export const mpaMe = () => uid(viewer()?.employee_id ?? '9999');
export const mpaExpire = () => { const now = Date.now(); for (const r of mpaReqs) if (r.status === 'open' && Date.parse(r.expires_at) < now) { r.status = 'expired'; r.decided_at = new Date().toISOString(); r.row_version += 1; } };

/** PMO bundle J-2 (contracts 0.15.9670-0.15.9677): the path and automation mock state (one on-prem installation). */
interface PmoPathTickRow { code: string; name_en: string; name_ar: string; enabled: boolean; schedule: string; last_run_at: string | null; last_result: Record<string, unknown> | null }
export interface PmoPathFlowRow { id: string; code: string; name_en: string; name_ar: string; kind: string; trigger: Record<string, unknown>; actions: Record<string, unknown>[]; enabled: boolean; version: number; created_at: string; updated_at: string }
export const PP = () => (C() as ReturnType<typeof C> & { pmoPath?: {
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
export const ppTicks = () => ({ ticks: PP().ticks, runs_24h: PP().ticks.reduce((n, t) => n + (t.last_run_at ? 1 : 0), 0) });
export const ppFlows = () => ({ flows: PP().flows, kinds: ppKinds() });
export const ppKinds = () => ([
  { kind: "gate_decided", name_en: "Gate decided", name_ar: "صدر قرار بوابة", event: "gate_decided", subject: "stage_gate_decision", dedupe: "decision", notify_kind: "pmo_gate_decision", description_en: "A stage gate decision was recorded for a project or a site.", description_ar: "سُجِّل قرار بوابة مرحلة لمشروع أو موقع." },
  { kind: "demand_accepted", name_en: "Demand accepted", name_ar: "قُبل طلب", event: "demand_accepted", subject: "pmo_demand", dedupe: "demand", notify_kind: "pmo_demand_accepted", description_en: "A demand was accepted and exactly one project was created for it.", description_ar: "قُبل طلب وأُنشئ له مشروع واحد بالضبط." },
] as const);
export const ppGovernance = () => ({
  current: "controlling",
  types: ([
    ["supportive", "project", false, false, "project", "The project decides; the PMO advises and supports.", "المشروع يقرر؛ ومكتب إدارة المشاريع يرشد ويدعم."],
    ["controlling", "pmo_approval", true, false, "pmo", "The PMO members approve; the project executes.", "أعضاء مكتب إدارة المشاريع يعتمدون؛ والمشروع ينفذ."],
    ["directive", "pmo_decides", true, true, "pmo", "The PMO office decides and manages directly.", "مكتب إدارة المشاريع يقرر ويدير مباشرة."],
    ["strategic", "portfolio_board", true, false, "portfolio_board", "The named portfolio-board members decide; the PMO coordinates.", "أعضاء مجلس المحفظة المسمّون يقررون؛ ومكتب إدارة المشاريع ينسق."],
  ] as const).map(([type, approval_routing, compliance_mandatory, direct_management, decision_rights, description_en, description_ar]) => ({ type, approval_routing, compliance_mandatory, direct_management, decision_rights, description_en, description_ar })),
});
export const ppAreas = () => {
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
export type PmoMockConnector = { key: string; kind: string; display_name_en: string; display_name_ar: string; source_pr: number | null; source_ref: string | null; state: string; health: string; error_code: string | null; error_message: string | null; error_since: string | null; last_seen_at: string | null; sort_order: number; updated_at: string; probe_present: boolean; admin_set?: boolean };
export const pmoConnectors: PmoMockConnector[] = [
  { key: 'erp', kind: 'erp', display_name_en: 'ERP', display_name_ar: 'نظام تخطيط الموارد', source_pr: 3862, source_ref: 'integration_links (#3862)', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The ERP integration capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 10, updated_at: '2026-12-15T00:00:00.000Z', probe_present: true },
  { key: 'dashboard', kind: 'erp_screens', display_name_en: 'Dashboard (ERP screens)', display_name_ar: 'لوحة التحكم (شاشات النظام)', source_pr: 3784, source_ref: 'ERP screens (#3784), web-only; state set by a settings admin', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The ERP screens are not confirmed present yet; a settings admin confirms them here.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 20, updated_at: '2026-12-15T00:00:00.000Z', probe_present: false },
  { key: 'connect', kind: 'connect', display_name_en: 'Connect', display_name_ar: 'الاتصال', source_pr: 3813, source_ref: 'Connect (#3812, #3813, #3814)', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The Connect capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 30, updated_at: '2026-12-15T00:00:00.000Z', probe_present: true },
  { key: 'mobile', kind: 'mobile', display_name_en: 'Mobile', display_name_ar: 'الجوال', source_pr: 3856, source_ref: 'Mobile (#3856); connect-mobile devices/push/sync', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The mobile capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 40, updated_at: '2026-12-15T00:00:00.000Z', probe_present: true },
  { key: 'odata_bi', kind: 'odata', display_name_en: 'OData / BI feed', display_name_ar: 'تغذية البيانات', source_pr: 3849, source_ref: 'OData/BI feed (#3849)', state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: 'The OData/BI feed capability is not present in this database yet.', error_since: '2026-12-15T00:00:00.000Z', last_seen_at: null, sort_order: 50, updated_at: '2026-12-15T00:00:00.000Z', probe_present: false },
];
export const pmoConnectorView = (c: PmoMockConnector) => {
  const { admin_set, ...rest } = c;
  if (c.key === 'dashboard') return rest.state === 'pending' && rest.error_code === 'unmerged_dependency' ? { ...rest, error_code: 'missing_erp_contract' } : rest;
  if (!c.probe_present) return { ...rest, state: 'pending', health: 'unknown', error_code: 'unmerged_dependency', error_message: `The ${c.display_name_en} capability is not present in this database yet.` };
  if (admin_set) return rest;
  if (c.key === 'erp') return { ...rest, state: 'not_configured', health: 'unknown', error_code: 'not_configured', error_message: 'ERP integration is present but no integration link is configured.' };
  return { ...rest, state: 'active', health: 'ok', error_code: null, error_message: null, error_since: null, last_seen_at: new Date().toISOString() };
};
export const pmoConnectorsView = () => pmoConnectors.map(pmoConnectorView);
export const PMO_WIRING_MODULES = [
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
export const PMO_WIRING_LINKS = [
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
export const pmoWiringChecks: { id: string; checked_at: string; checked_by: string | null; kind: string; item_key: string; status: string; detail: string; evidence: string }[] = [];
export const pmoWiringView = () => ({ checked_at: new Date().toISOString(), modules: PMO_WIRING_MODULES, links: PMO_WIRING_LINKS, connectors: pmoConnectorsView(), gaps: pmoGaps() });
export const pmoErrorStatesView = () => {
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
export interface PmoBaselineVersionRow { id: string; version: number; label: string; status: 'draft' | 'approved' | 'superseded'; cut_off_date: string | null; approved_at: string | null; approved_by: string | null; project_id: string | null; entries: PmoBaselineEntry[]; costs: PmoBaselineCostRow[] }
export interface PmoFinancialPeriodRow { id: string; code: string; label: string; start_date: string; end_date: string; currency: string; status: 'open' | 'closed'; created_at: string }
export interface PmoScenarioRefRow { id: string; source_kind: 'funding' | 'capacity' | 'schedule' | 'simulation' | 'monte_carlo' | 'portfolio' | 'roadmap'; source_id: string; created_at: string }
export interface PmoScenarioRow { id: string; code: string; kind: 'funding' | 'capacity' | 'schedule' | 'combined' | 'monte_carlo'; label: string; status: 'draft' | 'active' | 'archived'; refs: PmoScenarioRefRow[]; created_at: string }
export interface PmoPersonRateRow { person_id: string; hourly_rate: number; currency: string; updated_at: string }
export interface PmoCostMatchRow { version_id: string; site_id: string; currency: string; planned_cost: number; actual_invoices: number; actual_labour: number | null; labour_hours: number; labour_cost_complete: boolean; actual_cost: number | null; variance: number | null; period_id: string | null }
export const PB = () => (C() as ReturnType<typeof C> & { pmoBaseline?: {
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
export const pbCounters = () => {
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
export const pbStatus = () => ({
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

export const savedAiAnswers: { id: string; title: string; question: string; answer: string; sources: { entity: string; id: string; display: string }[]; ai_call_id: string | null; created_at: string }[] = [];
/**
 * PMO bundle J-4 (contracts 0.15.9690-0.15.9699): the PMO-features mock state.
 * The settings document, the live dependency record, and the programmes.
 */
export const PF = () => (C() as ReturnType<typeof C> & { pmoFeatures?: {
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
export const apiPerfState = {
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
export const apiPerfView = () => ({
  settings: apiPerfState.settings, window_hours: 24,
  routes: [{ method: 'GET', route: '/sites', samples: 120, p50_ms: 80, p95_ms: 240, p99_ms: 400,
    db_p95_ms: 150, app_p95_ms: 90, avg_queries: 6.5, max_queries: 21, nplus1_requests: 3, budget_breaches: 1 }],
  alerts: apiPerfState.alerts,
});
/** PMO bundle J-5 (contracts 0.15.9960-0.15.9965): the sales-readiness mock state (one on-prem installation). */
export interface SalesReadinessRun { id: string; kind: 'upgrade' | 'rollback'; from_version: string; to_version: string; status: 'ok' | 'failed' | 'rolled_back'; backup_ref: string | null; reason: string; recorded_at: string; recorded_by: string | null }
export interface SalesReadinessStep { step: 'domain' | 'branding' | 'identity' | 'mfa' | 'license' | 'backup'; status: 'pending' | 'done' | 'skipped'; choice: string | null; detail: string | null; updated_at: string; updated_by: string | null }
export interface SalesReadinessBackupRow { id: string; kind: 'full' | 'incremental'; location: string; size_bytes: number | null; checksum: string | null; status: 'ok' | 'failed' | 'running'; started_at: string; finished_at: string | null; recorded_at: string; recorded_by: string | null }
export interface SalesReadinessRestoreRow { id: string; backup_id: string; kind: 'drill' | 'restore'; status: 'requested' | 'ok' | 'failed'; requested_at: string; finished_at: string | null; note: string | null; requested_by: string | null }
export interface SalesReadinessSlaHours { critical: number; high: number; medium: number; low: number }
interface SalesReadinessSlaPlan { plan: 'standard' | 'premium'; response_hours: SalesReadinessSlaHours; resolution_hours: SalesReadinessSlaHours; business_hours: string; channels: string[] }
export interface SalesReadinessCaseRow { id: string; title: string; severity: 'critical' | 'high' | 'medium' | 'low'; status: 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed'; description: string | null; response_due_at: string; resolution_due_at: string; opened_at: string; opened_by: string | null; resolved_at: string | null; breached: boolean }
export const SR = () => (C() as ReturnType<typeof C> & { salesReadiness?: {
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
export const srStatus = () => {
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


// Setters for the mutable mock state above: handlers reassign through these
// because imported bindings are read-only (SKILLS-FIX-20261218-26 split).
export const setORCHESTRATION = (v: typeof ORCHESTRATION) => { ORCHESTRATION = v; };
export const setGOVERNANCE = (v: typeof GOVERNANCE) => { GOVERNANCE = v; };
export const setPmfSettings = (v: typeof pmfSettings) => { pmfSettings = v; };
export const setPmfSources = (v: typeof pmfSources) => { pmfSources = v; };
export const setPmfRates = (v: typeof pmfRates) => { pmfRates = v; };
export const setPmfClasses = (v: typeof pmfClasses) => { pmfClasses = v; };
export const setPmfEntries = (v: typeof pmfEntries) => { pmfEntries = v; };
export const setFbud = (v: typeof fbud) => { fbud = v; };
export const setPerf = (v: typeof perf) => { perf = v; };
export const setMapGoogleKey = (v: typeof mapGoogleKey) => { mapGoogleKey = v; };
export const setMapGoogleKeyVersion = (v: typeof mapGoogleKeyVersion) => { mapGoogleKeyVersion = v; };
export const setPC = (v: typeof PC) => { PC = v; };
export const setScoreCfg = (v: typeof scoreCfg) => { scoreCfg = v; };
export const setScoreAdj = (v: typeof scoreAdj) => { scoreAdj = v; };
export const setCustomF = (v: typeof customF) => { customF = v; };
export const setFrozen = (v: typeof frozen) => { frozen = v; };
export const setEnginesState = (v: typeof enginesState) => { enginesState = v; };
export const setFlState = (v: typeof flState) => { flState = v; };
export const setCmPushKeys = (v: typeof cmPushKeys) => { cmPushKeys = v; };
export const setMcState = (v: typeof mcState) => { mcState = v; };
export const setScState = (v: typeof scState) => { scState = v; };
export const setPmoTypeState = (v: typeof pmoTypeState) => { pmoTypeState = v; };
export const setPmoLimitsState = (v: typeof pmoLimitsState) => { pmoLimitsState = v; };
export const setReminderDays = (v: typeof reminderDays) => { reminderDays = v; };
export const setSecPagesBy = (v: typeof secPagesBy) => { secPagesBy = v; };
export const setDashState = (v: typeof dashState) => { dashState = v; };
export const setCwState = (v: typeof cwState) => { cwState = v; };
export const setFileSources = (v: typeof fileSources) => { fileSources = v; };
export const setLinkTypes = (v: typeof linkTypes) => { linkTypes = v; };
export const setEntityKinds = (v: typeof entityKinds) => { entityKinds = v; };
export const setSnapState = (v: typeof snapState) => { snapState = v; };
export const setTabState = (v: typeof tabState) => { tabState = v; };
export const setCxState = (v: typeof cxState) => { cxState = v; };
export const setRagState = (v: typeof ragState) => { ragState = v; };
export const setMultiProject = (v: typeof multiProject) => { multiProject = v; };
export const setPortfolioState = (v: typeof portfolioState) => { portfolioState = v; };
export const setRag2State = (v: typeof rag2State) => { rag2State = v; };
export const setFcState = (v: typeof fcState) => { fcState = v; };
export const setWdmState = (v: typeof wdmState) => { wdmState = v; };
export const setWxState = (v: typeof wxState) => { wxState = v; };
export const setCsState = (v: typeof csState) => { csState = v; };
export const setFmState = (v: typeof fmState) => { fmState = v; };
export const setExceptionState = (v: typeof exceptionState) => { exceptionState = v; };
export const setInsightState = (v: typeof insightState) => { insightState = v; };
export const setBandsState = (v: typeof bandsState) => { bandsState = v; };
export const setShwState = (v: typeof shwState) => { shwState = v; };
export const setInState = (v: typeof inState) => { inState = v; };
export const setObState = (v: typeof obState) => { obState = v; };
export const setChState = (v: typeof chState) => { chState = v; };
export const setGoalsState = (v: typeof goalsState) => { goalsState = v; };
export const setPmState = (v: typeof pmState) => { pmState = v; };
export const setMpaSettings = (v: typeof mpaSettings) => { mpaSettings = v; };
export const setCmState = (v: typeof cmState) => { cmState = v; };
export const setAskState = (v: typeof askState) => { askState = v; };

/** Live read access to the mutable settings state (S6861: no exported let). */
export const settingsState = {
  get ORCHESTRATION() { return ORCHESTRATION; },
  get GOVERNANCE() { return GOVERNANCE; },
  get pmfSettings() { return pmfSettings; },
  get pmfSources() { return pmfSources; },
  get pmfRates() { return pmfRates; },
  get pmfClasses() { return pmfClasses; },
  get pmfEntries() { return pmfEntries; },
  get fbud() { return fbud; },
  get perf() { return perf; },
  get mapGoogleKey() { return mapGoogleKey; },
  get mapGoogleKeyVersion() { return mapGoogleKeyVersion; },
  get PC() { return PC; },
  get scoreCfg() { return scoreCfg; },
  get customF() { return customF; },
  get frozen() { return frozen; },
  get enginesState() { return enginesState; },
  get flState() { return flState; },
  get cmPushKeys() { return cmPushKeys; },
  get cmState() { return cmState; },
  get mcState() { return mcState; },
  get scState() { return scState; },
  get pmoTypeState() { return pmoTypeState; },
  get pmoLimitsState() { return pmoLimitsState; },
  get reminderDays() { return reminderDays; },
  get dashState() { return dashState; },
  get cwState() { return cwState; },
  get fileSources() { return fileSources; },
  get linkTypes() { return linkTypes; },
  get entityKinds() { return entityKinds; },
  get snapState() { return snapState; },
  get tabState() { return tabState; },
  get cxState() { return cxState; },
  get ragState() { return ragState; },
  get multiProject() { return multiProject; },
  get portfolioState() { return portfolioState; },
  get rag2State() { return rag2State; },
  get fcState() { return fcState; },
  get wdmState() { return wdmState; },
  get wxState() { return wxState; },
  get csState() { return csState; },
  get askState() { return askState; },
  get fmState() { return fmState; },
  get exceptionState() { return exceptionState; },
  get insightState() { return insightState; },
  get bandsState() { return bandsState; },
  get shwState() { return shwState; },
  get inState() { return inState; },
  get obState() { return obState; },
  get chState() { return chState; },
  get goalsState() { return goalsState; },
  get pmState() { return pmState; },
  get mpaSettings() { return mpaSettings; },
  get mpaReqs() { return mpaReqs; },
  get mpaRels() { return mpaRels; },
};
