// Synthetic state for phase 3b: calendar, rules, freeze, DLP, notification policy, retention, sessions, security log.
import type { TableDisplaySetting } from '@/api/display';
import type { ExpiryRadarSetting } from '@/api/expiryRadar';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import type {
  NotificationsModule,
  ActiveSession, ContractorRules, ContractorsCompletenessReport, DlpSettings, IdleTaskAlertSetting, LogLegalHold, LogRetention, NotificationPolicy, NotificationTypeDef, SecurityLogEntry, SlaRuleSet, SlaTaskRule,
  ActiveSession, ContractorRules, ContractorsCompletenessReport, DlpSettings, IdleTaskAlertSetting, LogRetention, NotificationPolicy, NotificationTypeDef, SecurityLogEntry, SlaRuleSet, SlaTaskRule,
  StaffVisibility, TaskDefinition, TeamScopeMatch, TeamScopeMismatchReport, WeightSet, WorkflowGate, WorkflowMilestone,
} from '@/api/types';
import { HOLIDAYS } from './holidaysSeed';
import { byId, uid } from './ids';

/** Q143 (migration 0061): the 8 agreed team specializations and their functional groups. */
export const SPEC_SEED: { code: string; label_en: string; label_ar: string; group: 'CW' | 'TE' | null; groups: ('CW' | 'TE')[] }[] = [
  { code: 'TOWER_RT', label_en: 'Tower RT', label_ar: 'برج سطح', group: 'CW', groups: ['CW'] }, { code: 'TOWER_GF', label_en: 'Tower GF', label_ar: 'برج أرضي', group: 'CW', groups: ['CW'] },
  { code: 'ADAPTION', label_en: 'Adaption', label_ar: 'تهيئة الموقع', group: 'CW', groups: ['CW'] }, { code: 'TE', label_en: 'TE', label_ar: 'تركيب المعدات', group: 'TE', groups: ['TE'] },
  { code: 'DISMANTLE', label_en: 'Dismantle', label_ar: 'تفكيك', group: 'CW', groups: ['CW', 'TE'] }, { code: 'GECOL', label_en: 'GECOL', label_ar: 'كهرباء GECOL', group: null, groups: [] },
  { code: 'FIBER', label_en: 'Fiber', label_ar: 'ألياف', group: null, groups: [] }, { code: 'SURVEY', label_en: 'Survey', label_ar: 'مسح', group: null, groups: [] },
];

/** Q145 (synthetic): two running orders that no longer match. */
export const MISMATCH: TeamScopeMismatchReport = {
  as_of: '2026-11-04', match_version: 2,
  items: [
    { record_id: '9b400000-0000-4000-8000-000000000001', entity_id: '9b400000-0000-4000-8000-000000000011', site_id: '9b400000-0000-4000-8000-000000000021', site_code: 'TRP-0012', region_id: 1,
      scope: 'CW', delivery: 'Outsourced', order_status: 'Open', team: { id: '9b400000-0000-4000-8000-000000000031', name: 'Falcon Survey Crew', specializations: ['SURVEY'] },
      party: { id: '9b400000-0000-4000-8000-000000000041', name: 'Falcon Builders' }, checked_match_version: 1,
      problems: [{ code: 'specialization_mismatch', severity: 'eligibility', message: 'A Survey team (Falcon Survey Crew) cannot take a CW order (Settings, team / scope match).' },
        { code: 'safety_cert_expired', severity: 'info', message: 'The safety certificate of the team expired on 2026-10-01 (information only).' }] },
    { record_id: '9b400000-0000-4000-8000-000000000002', entity_id: '9b400000-0000-4000-8000-000000000012', site_id: '9b400000-0000-4000-8000-000000000022', site_code: 'TRP-0031', region_id: 1,
      scope: 'Tower Erection', delivery: 'Outsourced', order_status: 'Open', team: null, party: { id: '9b400000-0000-4000-8000-000000000042', name: 'Atlas Towers' }, checked_match_version: 2,
      problems: [{ code: 'stop_work', severity: 'eligibility', message: 'A Stop Work is active on the site (Permits & HSE).' }] },
  ],
};

/** Q142, Q110 (synthetic): contractors data to complete. */
export const COMPLETENESS: ContractorsCompletenessReport = {
  as_of: '2026-11-04',
  teams: [
    { team_id: '9b400000-0000-4000-8000-000000000051', name: 'Old Civil Team', party: { id: '9b400000-0000-4000-8000-000000000041', name: 'Falcon Builders' }, record_id: null, specialization_text: 'CW', safety_cert_expiry: null, issues: ['unknown_specialization'] },
    { team_id: '9b400000-0000-4000-8000-000000000052', name: 'Rooftop Crew B', party: { id: '9b400000-0000-4000-8000-000000000042', name: 'Atlas Towers' }, record_id: null, specialization_text: 'Tower RT', safety_cert_expiry: '2026-11-20', issues: ['safety_cert_due'] },
  ],
  parties: [{ party_id: '9b400000-0000-4000-8000-000000000043', name: 'Desert Works House', type: 'other', company_type: 'Civil Works House', record_id: null, issues: ['type_review', 'no_active_contract'] }],
  contracts: [{ contract_id: '9b400000-0000-4000-8000-000000000041', party: { id: '9b400000-0000-4000-8000-000000000041', name: 'Falcon Builders' }, contract_ref: 'FB-2025', origin: 'company', start_date: '2025-01-01', end_date: '2027-12-31', status: 'active', issues: ['scope_not_specified'] }],
};

const ref = (e: string) => ({ id: uid(e), display_name: byId(e).name_en, employee_id: e });
const at = (h: number, m = 0, d = 25) => `2026-10-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;

type Def = [NotificationTypeDef['code'], NotificationTypeDef['category'], string, string, boolean, boolean];
const DEFS: Def[] = [
  ['task_submitted_review', 'approvals', 'Task waits for review', 'مهمة بانتظار المراجعة', false, false], ['task_submitted_approval', 'approvals', 'Task waits for approval', 'مهمة بانتظار الاعتماد', false, false],
  ['approval_overdue_reminder', 'approvals', 'Approval reminder', 'تذكير بالاعتماد', false, false], ['approval_overdue_escalation', 'approvals', 'Approval escalation', 'تصعيد الاعتماد', false, false],
  ['no_holder', 'approvals', 'Level has no holder', 'مستوى بلا مسؤول', true, false], ['task_rejected', 'tasks', 'Task rejected', 'مهمة مرفوضة', false, false],
  ['holder_deactivated', 'tasks', 'Holder deactivated', 'حساب المسؤول معطل', false, false], ['sla_near_max', 'sla', 'SLA near maximum', 'اقتراب حد SLA', false, false],
  ['holiday_tentative_reminder', 'system', 'Tentative holiday reminder', 'تذكير بعطلة مبدئية', false, true], ['structural_freeze_lifted', 'system', 'Structural freeze lifted', 'رفع تجميد التغيير', false, true],
  ['repeated_failed_sign_in', 'security', 'Repeated failed sign-in', 'محاولات دخول فاشلة', false, true], ['audit_integrity_failure', 'security', 'Audit integrity failure', 'فشل سلامة السجل', true, true],
  ['retention_reduced', 'security', 'Retention reduced', 'تقليص مدة الاحتفاظ', true, true],
  ['due_date', 'sla', 'Due date approaching', 'اقتراب موعد استحقاق', false, false], ['due_date_overdue', 'sla', 'Due date overdue', 'تجاوز موعد الاستحقاق', false, false],
  ['due_date_escalation', 'sla', 'Due date overdue escalation', 'تصعيد تجاوز موعد الاستحقاق', false, false],
  ['expiry_radar', 'registers', 'Expiry radar', 'رادار انتهاء الصلاحية', false, false], ['daily_digest', 'system', 'Daily digest', 'الملخص اليومي', false, false],
  ['weekly_digest', 'system', 'Weekly digest', 'الملخص الأسبوعي', false, false], ['approval_digest', 'approvals', 'Approval digest', 'ملخص الاعتمادات', false, false],
];
export const CATALOGUE: NotificationTypeDef[] = DEFS.map(([code, category, label_en, label_ar, mandatory, admins]) => ({
  code, category, label_en, label_ar, kind: 'system', default_recipients: [admins ? 'system_admins' : 'holder'], eligible_roles: admins ? [] : 'all', system_admins_only: admins, mandatory: mandatory || category === 'security', immediate: mandatory,
  default_channels: { in_app: true, email: mandatory || category === 'approvals', sms: false, whatsapp: false, telegram: false, web_push: false, webhook: false, chat: false },
}));
const COLUMNS = [
  { kind: 'role' as const, id: '91000000-0000-4000-8000-000000000001', name: 'Project Manager' }, { kind: 'role' as const, id: '91000000-0000-4000-8000-000000000002', name: 'CW Team Lead' },
  { kind: 'group' as const, id: '92000000-0000-4000-8000-000000000001', name: 'System Admins' },
];

const EVENTS = ['sign_in_started', 'sign_in_succeeded', 'sign_in_failed', 'step_up_passed', 'signed_out', 'session_revoked_by_admin', 'callback_account_mismatch'] as const;
export const SEC_LOG: SecurityLogEntry[] = Array.from({ length: 36 }, (_, i) => {
  const ev = EVENTS[i % EVENTS.length], emp = ['1001', '1102', '1204', '1305'][i % 4], unknown = ev === 'sign_in_failed' && i % 2 === 0;
  return {
    id: 36 - i, at: at(7 + Math.floor((36 - i) / 4), (i * 7) % 60, 25 - Math.floor(i / 18)), event: ev, outcome: ev === 'sign_in_failed' || ev === 'callback_account_mismatch' ? 'failure' : ev === 'session_revoked_by_admin' ? 'info' : 'success',
    user: unknown ? null : ref(emp), actor: ev === 'session_revoked_by_admin' ? ref('1001') : null, identifier_masked: unknown ? `?a***#3f9c01d2ab${String(40 + (i % 3))}` : null,
    client_type: 'web', ip: `10.20.${i % 8}.${10 + i}`, user_agent: 'Chromium', session_id: null, request_id: `req-${1000 + i}`, details: null,
  } as SecurityLogEntry;
});

/** 0.14.2 (Q441): the kinds the code writes (mail_kind_catalogue of migration 0072); the first six are the go-live kinds. */
export const MAIL_KIND_CATALOGUE = [
  'task_assigned', 'register_assigned', 'snag_review', 'task_rejected', 'register_rejected', 'snag_rejected',
  'email_change_decided', 'email_change_requested', 'followed_change', 'gate_closed_again', 'holiday_tentative', 'import_batch', 'levels_converted', 'mention',
  'no_eligible_holder', 'order_team_mismatch', 'party_type_review', 'permit_transferred', 'phone_change_decided', 'phone_change_requested', 'site_draft_approved',
  'site_draft_assigned', 'site_draft_returned', 'site_region_moved', 'sla_negative_duration', 'snag_closed', 'snag_raised', 'team_safety_cert',
  'expiry_radar', 'approval_digest', 'weekly_digest', 'structure_proposal', 'structure_decision', 'due_date', 'due_date_overdue', 'due_date_escalation',
].map((kind, i) => ({ kind, recommended: i < 6 }));

export function initCfg() {
  return {
    holidays: HOLIDAYS.map((h) => ({ ...h })), weekend: { days: [5, 6], version: 1 },
    // 0.14.2 (Q440): the official calendar confirmation (calendar.official_confirmed); not confirmed at the start
    calConfirm: { confirmed: false, at: null as string | null, by: null as string | null, version: 1 },
    // 0.14.2 (Q441): mail.notification_kinds (empty during development) and a value the code does not write, to show the warning
    mailKinds: { kinds: [] as string[], unknown: [] as string[], version: 1, updated_at: null as string | null, updated_by: null as string | null },
    // 0.15.261: mail.policy (today's behaviour: on, internal only, no domain)
    mailPolicy: { enabled: true, mode: 'internal_only' as string, internal_domains: [] as string[], kinds: {} as Record<string, { enabled: boolean; mode: string }>, version: 0, updated_at: null as string | null, updated_by: null as string | null },
    // 0.15.1420: approvals.limits (empty: nothing is refused)
    approvalLimits: { rows: [] as { register_key: string; role: string; level: number; max_amount: number; amount_field: string }[], version: 0, updated_at: null as string | null, updated_by: null as string | null },
    // 0.14.6: imports.async_rows, the background threshold of batches (default 50, never changed in the seed)
    imports: { async_rows: 50, upload_policy: 'enforce' as 'enforce' | 'accept_incomplete', policy_version: 1, policy_updated_at: null as string | null, policy_updated_by: null as string | null, version: 1, updated_at: null as string | null, updated_by: null as string | null },
    // 0.15.1: nav.layout, the shared order of the side menu (null: the default of the code)
    navLayout: { layout: null as unknown, version: 1, updated_at: null as string | null, updated_by: null as string | null },
    freeze: { active: true, starts_on: '2026-11-01', ends_on: '2027-01-31', lifted: false, lifted_at: null, lifted_by: null, lift_reason: null, blocked_operations: ['publishWorkflowVersion'], version: 1 },
    dlp: { current: { version: 2, cw_months: 3, te_months: 12, effective_from: '2026-09-01', reason: 'Contract terms', changed_by: ref('1001'), changed_at: '2026-09-01T08:00:00Z' }, history: [
      { version: 2, cw_months: 3, te_months: 12, effective_from: '2026-09-01', reason: 'Contract terms', changed_by: ref('1001'), changed_at: '2026-09-01T08:00:00Z' },
      { version: 1, cw_months: 3, te_months: 12, effective_from: '2026-01-01', reason: 'Seed', changed_by: ref('1001'), changed_at: '2026-01-01T08:00:00Z' }] } as DlpSettings,
    idle: { enabled: true, working_days: 2, version: 1 } as IdleTaskAlertSetting,
    // 0.15.640 (migration 0760): the expiry radar (the registers it watches, and the date fields that can be chosen)
    expiryRadar: {
      enabled: true, version: 1,
      // 4731: the two reminder sources, off by default
      contract_payments: { enabled: false, lead_days: [7, 14] },
      delegation_ends: { enabled: false, lead_days: [7, 14], roles: true, delegations: true, groups: true },
      registers: [
        { register_key: 'permits_hse', name_en: 'Permits & HSE', name_ar: 'التصاريح والسلامة', field: 'valid_to', field_label_en: 'Valid To', field_label_ar: 'ساري حتى', lead_days: [7, 14, 30] },
        { register_key: 'acquisition', name_en: 'Acquisition', name_ar: 'الاستحواذ', field: 'lease_expiry_date', field_label_en: 'Lease Expiry Date', field_label_ar: null, lead_days: [7, 14, 30] },
      ],
      candidates: [
        { register_key: 'permits_hse', name_en: 'Permits & HSE', name_ar: 'التصاريح والسلامة', fields: [{ code: 'valid_from', label_en: 'Valid From', label_ar: 'ساري من' }, { code: 'valid_to', label_en: 'Valid To', label_ar: 'ساري حتى' }] },
        { register_key: 'acquisition', name_en: 'Acquisition', name_ar: 'الاستحواذ', fields: [{ code: 'lease_expiry_date', label_en: 'Lease Expiry Date', label_ar: null }] },
        { register_key: 'tools_equipment', name_en: 'Tools & Equipment', name_ar: 'الأدوات والمعدات', fields: [{ code: 'next_due_date', label_en: 'Next Due Date', label_ar: 'تاريخ الاستحقاق القادم' }] },
      ],
    } as ExpiryRadarSetting,
    // 0.15.64 (W8): the defaults of the Display menu of the site-data tables (null until read, then the seed)
    tableDisplay: undefined as TableDisplaySetting | undefined,
    uiFeatures: undefined as UiFeaturesSetting | undefined,
    // Q97 seed of migration 0043 as converted by 0061 (P4b, Q143, Q144): the 8 catalogue codes, the old column CW as the group CW, HLC takes a Fiber team.
    scopeMatch: {
      specializations: SPEC_SEED.map((s) => s.code),
      groups: ['CW', 'TE'],
      catalogue: SPEC_SEED.map((s) => ({ ...s, aliases: [], is_active: true })),
      scopes: [
        { scope: 'CW', exempt: false, allowed: [], allowed_groups: ['CW'] }, { scope: 'Tower Erection', exempt: false, allowed: [], allowed_groups: ['CW'] },
        { scope: 'Site Adaption', exempt: false, allowed: [], allowed_groups: ['CW'] }, { scope: 'TE Installation', exempt: false, allowed: ['TE'], allowed_groups: [] },
        { scope: 'CW Dismantle', exempt: false, allowed: ['DISMANTLE'], allowed_groups: ['CW'] }, { scope: 'TE Dismantle', exempt: false, allowed: ['TE', 'DISMANTLE'], allowed_groups: ['CW'] },
        { scope: 'STA', exempt: false, allowed: [], allowed_groups: [] }, { scope: 'ST', exempt: false, allowed: [], allowed_groups: [] },
        { scope: 'GECOL', exempt: false, allowed: ['GECOL'], allowed_groups: ['CW'] }, { scope: 'HLC', exempt: true, allowed: ['FIBER'], allowed_groups: [] },
      ],
      version: 2, can_edit: true, updated_at: '2026-11-04T08:00:00Z', updated_by: null,
    } as TeamScopeMatch,
    // 0.12.9 (P4b, Q145, Q147, D145b): the contractor rules
    contractorRules: {
      safety_cert_lead_days: 30, recipient_roles: ['PROC_TEAM'], cw_delivery_scopes: ['CW', 'Tower Erection', 'Site Adaption', 'CW Dismantle'],
      internal_team_types: ['Internal', 'In-House'], closed_order_statuses: ['Closed', 'Cancelled', 'Completed'], version: 1, updated_at: '2026-11-04T08:00:00Z', updated_by: null,
    } as ContractorRules,
    policy: {
      enabled: true, timezone: 'Africa/Tripoli', digest_hour: 8, work_days_follow_calendar: true, work_days: [0, 1, 2, 3, 4],
      thresholds: { approval_remind_hours: 48, approval_escalate_days: 5, sla_warning_days_before_max: 2, rate_cap_per_hour: 50, retention_days: 180 }, columns: COLUMNS,
      matrix: CATALOGUE.map((c) => ({ type_code: c.code, channels: { ...c.default_channels }, cells: c.system_admins_only ? [{ kind: 'group' as const, id: COLUMNS[2].id, on: true }] : COLUMNS.slice(0, 2).map((x) => ({ kind: x.kind, id: x.id, on: true })) })),
      version: 1,
    } as NotificationPolicy,
    retention: { system_log_days: 365, security_log_days: 730, audit_log_days: 365, version: 1 } as LogRetention,
    legalHold: { enabled: false, scope: ['audit_log'], matter: '', hold_until: null, notify_on_release: true, active: false, version: 1, updated_at: null, updated_by: null } as LogLegalHold,
    // ENG-24 (0.15.3030): the unified notifications switch, off by default.
    notificationsModule: { enabled: false, version: 0, updated_at: null, updated_by: null } as NotificationsModule,
    retention: { system_log_days: 365, security_log_days: 730, audit_log_years: 10, version: 1 } as LogRetention,
    visibility: { fields: { email: { default_visible: true, allow: [], deny: [] }, phone: { default_visible: true, allow: [], deny: [] } }, version: 1 } as StaffVisibility,
    hidden: {} as Record<string, string[]>,
    sessions: [
      { id: '97000000-0000-4000-8000-000000000001', emp: '1001', idleMin: 0, screen: '/admin/online', client: 'web', current: true },
      { id: '97000000-0000-4000-8000-000000000002', emp: '1102', idleMin: 1, screen: '/approvals', client: 'web' },
      { id: '97000000-0000-4000-8000-000000000003', emp: '1102', idleMin: 42, screen: '/sites', client: 'mobile' },
      { id: '97000000-0000-4000-8000-000000000004', emp: '1204', idleMin: 12, screen: '/my-work', client: 'web' },
    ] as { id: string; emp: string; idleMin: number; screen: string; client: ActiveSession['client_type']; current?: boolean }[],
    jobs: {} as Record<string, { polls: number }>,
    secLogReads: 0,
    tampered: false,
    actingDelegate: false,
    slaSets: initSla(),
    weightSets: initWeights(),
  };
}

// ---- workflow catalogue for the SLA start-event picker (milestones, gates, tasks of the version in force)
const MS: [string, string, string][] = [
  ['site_release', 'Site Release', 'إطلاق الموقع'], ['pre_cw', 'PRE-CW Completion', 'اكتمال ما قبل الأعمال المدنية'], ['cw', 'CW Completion', 'اكتمال الأعمال المدنية'], ['site_rfi', 'Site RFI', 'جاهزية الموقع'],
  ['te_installation', 'TE Completion', 'اكتمال تركيب TE'], ['on_air', 'On-Air', 'البث'], ['te_pac', 'TE PAC', 'قبول TE المبدئي'], ['kpi_acceptance', 'KPI Acceptance', 'قبول مؤشرات الأداء'], ['hoto', 'HOTO', 'التسليم'], ['final_closure', 'Final Closure', 'الإغلاق النهائي'],
];
export const MILESTONES: WorkflowMilestone[] = MS.map(([code, name_en, name_ar], i) => ({ code, seq: i + 1, canonical_seq: i + 1, name_en, name_ar, formula_kind: 'master', counts_in_project_status: i < 8, master_export_column: null }));
export const GATES: WorkflowGate[] = MS.slice(1).map(([code, name_en, name_ar], i) => ({ code: `gate_${MS[i][0]}_${code}`, from_milestone: MS[i][0], to_milestone: code, name_en: `Gate: ${MS[i][1]} to ${name_en}`, name_ar: `بوابة: ${MS[i][2]} إلى ${name_ar}`, conditions: [{ type: 'milestone', ref: MS[i][0] }] }));
const TD: [string, string, string, string][] = [
  ['A1', 'SAR (each candidate)', 'تقرير مسح الموقع', 'site_release'], ['A2', 'TSSR', 'TSSR', 'site_release'], ['A3', 'Owner contract', 'عقد المالك', 'site_release'], ['A4', 'LLD', 'LLD', 'site_release'],
  ['B3', 'CW access permission', 'تصريح دخول الأعمال المدنية', 'pre_cw'], ['B6', 'Layout drawing', 'مخطط التخطيط', 'pre_cw'], ['D1', 'TE Access', 'وصول TE', 'site_rfi'], ['D5', 'Power-on test', 'اختبار التشغيل', 'te_installation'],
  ['D14', 'Antenna installation', 'تركيب الهوائي', 'te_installation'], ['D16', 'TE PAC', 'قبول TE المبدئي', 'te_pac'],
];
export const TASK_DEFS: TaskDefinition[] = TD.map(([code, name_en, name_ar, stage_code], i) => ({ id: `9b000000-0000-4000-8000-0000000000${String(i + 10)}`, code, name_en, name_ar, stage_code, sort_order: i + 1, predecessors: [], is_active: true, version: 1 }));
export const START_EVENT_CODES = new Set([...MILESTONES.map((m) => m.code), ...GATES.map((g) => g.code), ...TASK_DEFS.map((t) => t.code)]);
export const CALENDAR_CODES = ['LY'];
export const SCENARIOS = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'];
/** Open (not approved) tasks per task code, used by the SLA preview. */
export const OPEN_TASKS: Record<string, number> = { A2: 14, A4: 9, B3: 11, D1: 7, D5: 5, D14: 6 };

// ---- SLA rule sets: version 1 (seed, closed) and version 2 (in force). `_rev` is the ETag.
export type SlaSetRec = SlaRuleSet & { _rev: number };
const rule = (task_code: string, min: number, max: number, start_event: string, overrides: SlaTaskRule['overrides'] = []): SlaTaskRule => ({ task_code, min_working_days: min, max_working_days: max, start_event, calendar_code: 'LY', overrides });
const SEED_RULES = (): SlaTaskRule[] => [rule('A2', 3, 5, 'site_release'), rule('A4', 2, 4, 'site_release'), rule('B3', 2, 3, 'pre_cw'), rule('D1', 1, 3, 'site_rfi'), rule('D5', 2, 4, 'te_installation'), rule('D14', 2, 4, 'te_installation')];
function initSla(): SlaSetRec[] {
  const v2 = SEED_RULES(); v2[5] = rule('D14', 2, 4, 'te_installation', [{ scenario: 'hot_swap', min_working_days: 1, max_working_days: 2 }]);
  return [
    { id: '99000000-0000-4000-8000-000000000002', version: 2, status: 'published', is_active: true, effective_from: '2026-09-01', effective_to: null, base_version: 1, reason: 'Hot Swap is faster on D14', created_by: ref('1001'), created_at: '2026-08-30T08:00:00Z', published_by: ref('1001'), published_at: '2026-08-30T09:00:00Z', apply_to_open_tasks: false, affected_open_tasks: 0, rule_count: v2.length, rules: v2, _rev: 1 },
    { id: '99000000-0000-4000-8000-000000000001', version: 1, status: 'published', is_active: false, effective_from: '2026-01-01', effective_to: '2026-09-01', base_version: null, reason: 'Seed', created_by: ref('1001'), created_at: '2026-01-01T08:00:00Z', published_by: ref('1001'), published_at: '2026-01-01T08:00:00Z', apply_to_open_tasks: false, affected_open_tasks: 0, rule_count: 6, rules: SEED_RULES(), _rev: 1 },
  ];
}

// ---- weight sets
const w = (code: string, name_en: string, name_ar: string, weight: number, items: { code: string; name_en: string; name_ar?: string; weight: number; unit?: string; measure_rule?: string }[] = []) => ({ code, name_en, name_ar, weight, items });
export type WeightRec = WeightSet & { _rev: number };
const PS = (a: number[]) => [
  w('a1', 'Site Release', 'إطلاق الموقع', a[0], [{ code: 'a1_1', name_en: 'TSSR', name_ar: 'TSSR', weight: 60, unit: 'site', measure_rule: 'Approved TSSR counts 1' }, { code: 'a1_2', name_en: 'LLD', name_ar: 'LLD', weight: 40, unit: 'site', measure_rule: 'Approved LLD counts 1' }]),
  w('a2', 'PRE-CW', 'ما قبل الأعمال المدنية', a[1], [{ code: 'a2_1', name_en: 'Access', name_ar: 'الوصول', weight: 100, unit: 'site', measure_rule: 'Access permission approved' }]),
  w('a3', 'CW', 'الأعمال المدنية', a[2], [{ code: 'a3_1', name_en: 'Civil works', name_ar: 'الأعمال المدنية', weight: 100, unit: '%', measure_rule: 'Contractor progress, approved weekly' }]),
  w('a4', 'Site RFI', 'جاهزية الموقع', a[3]), w('a5', 'TE', 'تركيب TE', a[4]), w('a6', 'On-Air', 'البث', a[5]), w('a7', 'TE PAC', 'قبول TE', a[6]), w('a8', 'KPI', 'مؤشرات الأداء', a[7]),
];
function initWeights(): WeightRec[] {
  const base = { reason: 'Seed', changed_by: ref('1001'), created_at: '2026-01-01T08:00:00Z', published_at: '2026-01-01T08:00:00Z', _rev: 1 };
  return [
    { ...base, id: '98000000-0000-4000-8000-000000000001', code: 'project_status', version: 3, status: 'published', is_active: true, effective_from: '2026-09-01', effective_to: null, reason: 'Re-weight CW and TE', activities: PS([12, 8, 5, 25, 20, 12, 13, 5]) },
    { ...base, id: '98000000-0000-4000-8000-000000000003', code: 'project_status', version: 2, status: 'published', is_active: false, effective_from: '2026-03-01', effective_to: '2026-09-01', activities: PS([10, 10, 10, 20, 20, 10, 15, 5]) },
    { ...base, id: '98000000-0000-4000-8000-000000000004', code: 'project_status', version: 1, status: 'published', is_active: false, effective_from: '2026-01-01', effective_to: '2026-03-01', activities: PS([12, 8, 5, 25, 20, 12, 13, 5]) },
    {
      ...base, id: '98000000-0000-4000-8000-000000000002', code: 'health_index', version: 1, status: 'draft', is_active: false, effective_from: '2026-11-01', reason: 'Draft for review', published_at: null,
      activities: [w('h1', 'Schedule', 'الجدول', 50, [{ code: 'h1_1', name_en: 'On time', weight: 70 }, { code: 'h1_2', name_en: 'Late', weight: 20 }]), w('h2', 'Quality', 'الجودة', 40)],
    },
  ] as WeightRec[];
}
