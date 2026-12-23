import type { Brand } from '@/lib/brands';
import { APPEARANCE_OPTIONS } from '../lib/appearance';
import type { ApprovalItem, BallInCourt, Comment, DocumentSlot, Matrix, Me, Session, SiteDraft, TaskDetail, TaskSummary, UserRef, WorkflowStep } from '@/api/types';
import { initAdmin } from './adminData';
import { initCfg } from './settingsData';
import { initOrg } from './orgData';
import { byId, staffRef, uid } from './ids';
import { holdersOf, initialMatrix } from './matrixData';
import { initRegisters } from './registersData';
import { initX, seedNotifications } from './xData';
import { initWarehouse } from './warehouseData';
import { STAFF } from './staff';
import { HYBRID } from '@/lib/hybrid';

/** Accounts offered on the fake Microsoft page. `linked=false` = first sign-in (needs employee ID). */
export const ACCOUNTS: Record<string, { employee_id: string | null; name: string; email: string; status: 'active' | 'pending_assignment'; nav: string[] }> = {
  pm: { employee_id: '1001', name: 'Demo User 01', email: 'demo.user.01@example.com', status: 'active', nav: ['my_work', 'daily_plan', 'inbox', 'workload', 'acceptance_tests', 'tenders', 'corrective_work_orders', 'capacity', 'status_updates', 'approvals', 'sites', 'dashboard', 'templates', 'ai', 'admin.users', 'admin.roles', 'admin.groups', 'admin.delegation', 'absence', 'admin.matrix', 'admin.settings', 'admin.security_log', 'audit', 'messages', 'announcements', 'ask', 'procurement', 'gecol', 'hlc', 'permits_hse', 'dismantle', 'contractors', 'warehouse', 'quality', 'issues', 'risks', 'change_control', 'readiness', 'as_built', 'meetings', 'rf_design', 'acquisition', 'car_dispatcher', 'financial_advances', 'incidents', 'lessons_learned', 'invoices', 'deliverables', 'tools_equipment', 'permit_to_work', 'ehs_certificates', 'ppe_issues', 'sms_connectors', 'calendar_connectors', 'site_daily_reports', 'contract_boq', 'warranty_dlp', 'hse_indicators'] },
  reviewer: { employee_id: '1102', name: 'Demo User 02', email: 'demo.user.02@example.com', status: 'active', nav: ['my_work', 'daily_plan', 'inbox', 'workload', 'status_updates', 'approvals', 'sites', 'templates', 'absence', 'messages', 'procurement', 'gecol', 'hlc', 'permits_hse', 'dismantle', 'warehouse', 'as_built'] },
  auditor: { employee_id: '1103', name: 'Demo User 03', email: 'demo.user.03@example.com', status: 'active', nav: ['my_work', 'inbox', 'approvals', 'admin.security_log', 'messages'] },
  newbie: { employee_id: null, name: 'New Employee', email: 'new.employee@example.com', status: 'pending_assignment', nav: [] },
  engineer: { employee_id: '1204', name: 'Sami Nuri', email: 'sami.nuri@example.com', status: 'active', nav: ['my_work', 'daily_plan', 'inbox', 'approvals', 'sites', 'status_updates', 'absence', 'messages'] },
  pending: { employee_id: '1211', name: 'Wael Saadi', email: 'wael.saadi@example.com', status: 'pending_assignment', nav: [] },
  guest: { employee_id: null, name: 'Guest Visitor', email: 'guest.visitor@example.com', status: 'active', nav: ['sites', 'dashboard', 'reports'] },
};

/** Demo passwords for the synthetic accounts (README). Local sign-in only; never real secrets. */
export const DEMO_PASSWORDS: Record<string, string> = {
  pm: 'Demo-Pm-2026-pass', engineer: 'Demo-Staff-2026-pass', reviewer: 'Demo-Lead-2026-pass', auditor: 'Demo-Audit-2026-pass', pending: 'Demo-Pending-2026-pass', newbie: 'Demo-First-2026-pass',
};
/** First sign-in demo account: its temporary password must be changed (and it then asks for the employee ID). */
const MUST_CHANGE_DEMO = new Set(['newbie']);

/** Two-factor of one account (mock): `on` = an admin turned it on; `secret` null = not enrolled yet. Codes are kept in clear here only. */
type TwoFactorMock = {
  on: boolean; secret: string | null; pending: string | null; codes: string[]; lastStep: number | null; failures: number;
  /** The one-time enrolment code an admin hands over (contract 0.6.0), in clear here only; null once used. */
  enrolCode?: string | null; enrolExpires?: number | null;
  /** 0.9.2: an admin enforces it (turned it on, or marked it): the user cannot turn it off. Self-service: the pending secret of the profile flow. */
  enforced?: boolean; selfPending?: string | null;
};
export type Cred = { password: string; must_change: boolean; failures: number; locked_until: number | null; enabled: boolean; tf?: TwoFactorMock };
export const tfLabel = (c: Cred | null | undefined): 'off' | 'pending_enrolment' | 'on' => (!c?.tf?.on ? 'off' : c.tf.secret ? 'on' : 'pending_enrolment');
/** Credentials of an account key ('pm', ..., 'u:<uuid>' for created users, 'e:<id>' for registry staff after a reset). Demo accounts are seeded on first use. */
export function cred(key: string, create = false): Cred | null {
  const d = db();
  d.auth ??= {};
  if (!d.auth[key] && key in DEMO_PASSWORDS) d.auth[key] = { password: DEMO_PASSWORDS[key], must_change: MUST_CHANGE_DEMO.has(key), failures: 0, locked_until: null, enabled: true };
  if (!d.auth[key] && create) d.auth[key] = { password: '', must_change: true, failures: 0, locked_until: null, enabled: true };
  return d.auth[key] ?? null;
}
/** Sign-in attempt times, kept in memory only: 10 per minute answer 429 (the IP limit of ADR 0012). */
export const attempts: number[] = [];

type MockTask = TaskSummary & {
  submitted_by: string; waiting_since: string; level_kind: 'review' | 'approve'; docs: string[]; external: string; entered_by: string;
  /** Generated site-grid tasks (mocks/sites.ts) carry their own slots, steps and comments once touched. */
  claimed_by?: UserRef; actual_start?: string | null; claim_pool?: boolean;
  gen?: boolean; slots?: DocumentSlot[]; steps?: WorkflowStep[]; comments?: Comment[]; locks?: { kind: 'predecessor_not_approved' | 'gate_closed'; message: string; ref_code?: string }[];
};

const mk = (n: number, site: string, region: number, code: string, name: string, kind: 'review' | 'approve', by: string, extra: Partial<TaskSummary> & { claim_pool?: boolean } = {}, state?: TaskSummary['state']): MockTask => ({
  id: `10000000-0000-4000-8000-00000000${String(n).padStart(4, '0')}`,
  site_id: `20000000-0000-4000-8000-00000000${String(n).padStart(4, '0')}`,
  site_code: site, region_id: region, task_code: code, name_en: name, name_ar: null, stage_code: code.startsWith('D') ? 'te_pac' : 'site_release',
  state: state ?? (kind === 'review' ? 'in_review' : 'in_approval'), current_level: kind === 'review' ? 2 : 3, levels_required: 3,
  planned_date: '2026-10-14', actual_date: '2026-10-19', sla: { colour: 'green', min_wd: 3, max_wd: 5, elapsed_wd: 2, due_date: '2026-10-27' },
  slots_filled: 1, slots_required: 1, return_count: 0, ...extra, version: 1,
  submitted_by: by, waiting_since: `2026-10-${String(24 - (n % 6)).padStart(2, '0')}T08:30:00Z`, level_kind: kind, entered_by: by,
  docs: [`${code}_scan1.pdf`], external: 'A&T Global',
});

const fresh = () => ({
  tasks: [
    mk(1, 'WM105', 3, 'D14', 'PAT · NOC alarms', 'approve', '1204'),
    mk(2, 'GM117', 6, 'A2', 'TSSR approval', 'approve', '1102'),
    mk(3, 'MI129', 2, 'A3', 'Site acquisition · contract signed', 'approve', '1102'),
    mk(4, 'SB121', 7, 'D16', 'TE PAC', 'approve', '1205'),
    mk(5, 'GM131', 6, 'D16', 'TE PAC', 'approve', '1205'),
    mk(6, 'TR204', 1, 'B3', 'CW access permission', 'review', '1204', { claim_pool: true }),
    mk(7, 'ZW310', 4, 'B6', 'Layout drawing', 'review', '1205', { last_return_note: 'Date before access permit' }),
  ] as MockTask[],
  /** Tasks the viewer submitted and is waiting on, and one overdue. */
  extra: [
    mk(8, 'BG220', 5, 'D5', 'Power-on test', 'approve', '1001', { sla: { colour: 'red', min_wd: 2, max_wd: 4, elapsed_wd: 6, due_date: '2026-10-20' }, idle_working_days: 3 }, 'entry'),
  ] as MockTask[],
  /** Generated site tasks changed by the user (full copies, keyed by task id). */
  ov: {} as Record<string, MockTask>,
  matrix: initialMatrix() as Matrix,
  reg: initRegisters(),
  wh: initWarehouse(),
  notifications: seedNotifications(),
  /** 0.14.0 (Q460): the site drafts (manual entry of new sites); a site exists only when L2 approves. */
  siteDrafts: [] as (SiteDraft & { by: string })[],
  /** 0.15.4 (migration 0085): the workflow locks switched on mock sites (site id -> locked; absent = locked). */
  siteLocks: {} as Record<string, boolean>,
  /** Phase 4b: follows, weekly status updates and the comment threads of register records. */
  x: initX(),
  admin: initAdmin(),
  org: initOrg(),
  cfg: initCfg(),
  session: null as null | { account: string; linked: boolean; stepupAt: number | null; employee_id?: string; method?: 'local' | 'm365' },
  auth: {} as Record<string, Cred>,
  /** Password right, code or enrolment still to do (the cookie sham_2fa of the real server). */
  pending: null as null | { account: string; kind: 'two_factor' | 'enrol' | 'device_code'; until: number },
  /** 0.9.2 self-service profile: the user's own edits (keyed by account) and the email change requests. */
  profiles: {} as Record<string, { display_name?: string; phone?: string | null; locale?: 'en' | 'ar'; theme?: 'light' | 'dark'; ui_brand?: Brand | null; ui_prefs?: Record<string, unknown>; email?: string; version: number }>,
  /** 0.15.41 (migration 0130): Settings, Identity & themes (setting ui.identity). */
  identity: initIdentity(),
  /** 0.15.97 (migration 0242): Settings, Screens, Login page (setting ui.login_page). */
  loginPage: initLoginPage(),
  fieldForms: initFieldForms(),
  fieldFormRows: [] as FieldFormRow[],
  capacityPlan: initCapacityPlan(),
  /** ENG-12 (migration 1452): the weekly timesheet mock - weeks by start day, entries by task|day, the one running timer. Here so a page reload keeps them. */
  time12: {
    weeks: {} as Record<string, { state: 'open' | 'submitted' | 'approved' | 'returned'; note: string | null }>,
    entries: {} as Record<string, { task_id: string; day: string; minutes: number; note: string | null; billable: boolean }>,
    timer: null as null | { task_id: string; started_at: string },
  },
  emailChanges: [] as { id: string; account: string; old_email: string; new_email: string; status: 'pending' | 'approved' | 'rejected' | 'cancelled'; requested_at: string; decided_at: string | null; decision_reason: string | null; decided_by: string | null;
    /** 0.12.6 (Q158): the code "mailed" to the new address (the mock has no mail: it is always the demo code), and the check made. */
    code?: string | null; attempts?: number; verify_sent_at?: string | null; verify_expires_at?: string | null; verified_at?: string | null; verified_via?: 'code' | 'admin_check' | null; identity_check?: string | null }[],
  /** 0.15.1661: the AI connection and its per-use audit (filled lazily by aiConfig()/aiCalls(); older saved mock states have none). */
  aiConfig: null as ReturnType<typeof initAi> | null,
  aiCalls: null as AiCallRec[] | null,
  aiSemantic: null as AiSemanticRec | null,
  aiSemanticState: null as Record<string, AiSemanticSourceStateRec> | null,
  aiVisual: null as AiVisualRec | null,
  aiVisualRows: null as Record<string, unknown>[] | null,
  aiAskSessions: null as AiAskSessionRec[] | null,
  /** 0.12.6 (D156): phone change requests (the phone is a sign-in identifier, changed only on an admin's approval). */
  phoneChanges: [] as { id: string; account: string; old_phone: string | null; new_phone: string | null; status: 'pending' | 'approved' | 'rejected' | 'cancelled'; requested_at: string; decided_at: string | null; decision_reason: string | null; decided_by: string | null }[],
});

export type Db = ReturnType<typeof fresh>;
const KEY = 'sham-mock-db';
let mem: Db = fresh();
const store = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

let lastRaw: string | null = null;
// Re-read only when another tab/reload changed storage, so objects held by a handler stay live until save().
export function db(): Db {
  const s = store()?.getItem(KEY) ?? null;
  if (s && s !== lastRaw) { mem = JSON.parse(s); lastRaw = s; }
  return mem;
}
export const save = () => { lastRaw = JSON.stringify(mem); store()?.setItem(KEY, lastRaw); };
export function resetDb() { mem = fresh(); lastRaw = null; attempts.length = 0; store()?.removeItem(KEY); }

const STEP_UP_SECONDS = 300;
export const stepUpValid = () => {
  if (HYBRID) return true; // hybrid: the real server decides for real endpoints; mocked ones must not loop
  const t = db().session?.stepupAt; return !!t && Date.now() - t < STEP_UP_SECONDS * 1000; };

/** Account key of an admin-list user: a demo account, a created local user, or a registry person. */
export function accountKeyOf(u: { employee_id: string; local?: { id: string } }) {
  if (u.local) return `u:${u.local.id}`;
  return Object.keys(ACCOUNTS).find((k) => ACCOUNTS[k].employee_id === u.employee_id) ?? `e:${u.employee_id}`;
}
/** Accounts that are not on the fake Microsoft page: created local users and registry staff with a reset password. */
function accountOf(key: string): (typeof ACCOUNTS)[string] | null {
  const u = db().admin.users.find((x) => accountKeyOf(x) === key);
  if (!u) return null;
  const s = STAFF.find((x) => x.employee_id === u.employee_id);
  return { employee_id: u.employee_id || null, name: u.local?.display_name ?? s?.name_en ?? '', email: u.local?.email ?? s?.email ?? '', status: u.status === 'active' ? 'active' : 'pending_assignment', nav: [] };
}

export function viewer() {
  const s = db().session;
  if (!s) return null;
  const a = ACCOUNTS[s.account] ?? accountOf(s.account);
  if (!a) return null;
  const employee_id = s.employee_id ?? a.employee_id;
  // An admin assignment (Users & Roles) activates a pending account and opens the basic navigation.
  const u = db().admin.users.find((x) => (x.local ? `u:${x.local.id}` === s.account : x.employee_id === employee_id));
  const active = s.linked && u?.status === 'active';
  return { ...a, employee_id, key: s.account, linked: s.linked, status: active ? ('active' as const) : a.status, nav: active && !a.nav.length ? ['my_work', 'inbox', 'approvals', 'sites', 'status_updates', 'absence', 'messages'] : a.nav };
}

export function sessionBody(): Session {
  const v = viewer();
  if (!v) return { authenticated: false, csrf_token: 'csrf-anon' };
  const s = db().session!;
  return {
    authenticated: true, csrf_token: 'csrf-mock', auth_method: s.method ?? 'm365', must_change_password: !!cred(s.account)?.must_change && s.method === 'local', needs_employee_id: !s.linked, status: s.linked ? v.status : 'pending_assignment',
    user: { id: uid(v.employee_id ?? '9999'), display_name: db().profiles?.[s.account]?.display_name ?? v.name, employee_id: s.linked ? v.employee_id : null },
    mfa: true, two_factor: { enabled: tfLabel(cred(s.account)) === 'on', recovery_codes_remaining: cred(s.account)?.tf?.codes.length ?? 0, enforced: !!cred(s.account)?.tf?.on && !!cred(s.account)?.tf?.enforced }, stepup_valid_until: stepUpValid() ? new Date(s.stepupAt! + STEP_UP_SECONDS * 1000).toISOString() : null,
    expires_at: new Date(Date.now() + 8 * 3600e3).toISOString(),
  };
}

function initIdentity() {
  return { default_brand: 'current' as Brand, allow_user_choice: true, defaults: {} as Record<string, string>, pref_options: APPEARANCE_OPTIONS as unknown as Record<string, string[]>, version: 1, updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string; employee_id: string | null },
    /** 0243: the workspace logo metadata (ui_assets); the bytes live in uiAssetBytes (not persisted). */
    logo: null as null | { key: string; mime: string; enabled: boolean; show_on_login: boolean; use_as_favicon: boolean; version: number; updated_at: string; updated_by: { id: string; display_name: string; employee_id: string | null } | null } };
}
function initLoginPage() {
  return {
    announcement_en: '', announcement_ar: '', announcement_kind: 'info' as 'info' | 'maintenance', animation: true,
    default_locale: null as 'en' | 'ar' | null, support_links: [] as { label_en: string; label_ar: string; url: string }[],
    ...initLoginCard(),
    version: 1, updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string; employee_id: string | null },
  };
}
type FieldFormKindRec = { code: string; name_en: string; name_ar: string; enabled: boolean; signature: boolean; quality?: Record<string, unknown>; fields: { key: string; label_en: string; label_ar: string; type: 'text' | 'longtext' | 'number' | 'yesno' | 'choice' | 'check'; required: boolean; options: string[]; photo?: string; qc?: { kind: string; severity: string; on_fail: string; blocking: boolean; optional?: boolean; measurement?: { unit: string; min?: number | null; max?: number | null; required: boolean } | null; comment_required_on_fail?: boolean; snag_type_code?: string; snag_scope?: string; ncr_stage?: string; ncr_target_days?: number } }[] };
export type FieldFormQcPointRec = { key: string; kind: string; severity: string; blocking: boolean; result: 'pass' | 'fail' | 'skipped'; status: 'pending' | 'approved' | 'rejected' | 'rework' | 'skipped'; followup: string; measurement: number | null; measurement_unit: string | null; comment: string | null; sampled: boolean; task_id: string | null; work_order_ref: string | null; acceptance_record_id: string | null; rework_of_submission_id: string | null; snag_id: string | null; ncr_record_id: string | null; decided_by: string | null; decided_at: string | null; decision_note: string | null; submitted_at: string };
export type FieldFormRow = { id: string; client_id: string; site_id: string; form_code: string; answers: Record<string, unknown>; signature: string | null; photos?: Record<string, string>; signer_name: string | null; captured_at: string; submitted_at: string; submitted_by: { id: string; display_name: string; employee_id: string | null } | null; links?: { task_id?: string | null; work_order_ref?: string | null; acceptance_record_id?: string | null; rework_of_submission_id?: string | null }; qc_points?: FieldFormQcPointRec[] };
function initFieldForms() {
  return { forms: [] as FieldFormKindRec[], version: 1, updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string; employee_id: string | null } };
}
/** 0.15.1496: the field form kinds and the filled forms (older saved mock states have none). */
export const fieldForms = () => (db().fieldForms ??= initFieldForms());
export const fieldFormRows = () => (db().fieldFormRows ??= []);
/** 0658: the render-only card fields and their defaults. */
export const CARD_KEYS = ['show_remember', 'show_language_switch', 'show_theme_switch', 'show_help', 'welcome_title_en', 'welcome_title_ar', 'welcome_subtitle_en', 'welcome_subtitle_ar',
  // 0828: layout, info panel, background, overlay and the frozen notice
  'layout', 'panel_side', 'panel_title_en', 'panel_title_ar', 'panel_text_en', 'panel_text_ar', 'panel_bullets_en', 'panel_bullets_ar', 'bg_mode', 'bg_transition', 'bg_interval_s', 'overlay_color', 'overlay_opacity', 'frozen', 'frozen_until', 'frozen_contact_url'] as const;
function initLoginCard() {
  return {
    show_remember: true, show_language_switch: true, show_theme_switch: true, show_help: true, welcome_title_en: '', welcome_title_ar: '', welcome_subtitle_en: '', welcome_subtitle_ar: '',
    layout: 'split' as 'single' | 'split', panel_side: 'start' as 'start' | 'end', panel_title_en: '', panel_title_ar: '', panel_text_en: '', panel_text_ar: '', panel_bullets_en: [] as string[], panel_bullets_ar: [] as string[],
    bg_mode: 'graphic' as 'graphic' | 'images', bg_transition: 'fade' as 'fade' | 'slide' | 'zoom', bg_interval_s: 8, overlay_color: 'default', overlay_opacity: 40,
    frozen: false, frozen_until: null as string | null, frozen_contact_url: '',
  };
}
type CapacityState = { skills: { code: string; name_en: string; name_ar: string }[]; crews: { id: string; region_id: number; name: string; size: number; skills: string[] }[]; efforts: { task_code: string; skill: string; person_days: number }[]; days_per_week: number; utilization_pct: number; horizon_weeks: number; version: number; updated_at: string | null; updated_by: null | { id: string; display_name: string; employee_id: string | null } };
function initCapacityPlan(): CapacityState {
  return { skills: [], crews: [], efforts: [], days_per_week: 5, utilization_pct: 80, horizon_weeks: 8, version: 1, updated_at: null, updated_by: null };
}
/** 0.15.595: the capacity planning settings (older saved mock states have none). */
export const capacityPlan = () => (db().capacityPlan ??= initCapacityPlan());
/** 0828: the background image slots (1 to 6) kept by the mock; the bytes stay in uiAssetBytes. */
export const loginBgSlots = () => { const c = loginPage() as unknown as { bg_slots?: { slot: number; version: number; mime: string; enabled: boolean }[] }; return (c.bg_slots ??= []); }
type AiProviderRec = { endpoint_url: string; models: string[]; default_model: string; timeout_ms: number; embeddings_model: string };
type AiCallRec = { id: string; feature: string; provider: 'local' | 'external'; model: string; status: string; error_code: string | null; request_bytes: number; response_bytes: number; created_at: string; finished_at: string | null; user: { id: string; display_name: string; employee_id: string | null } | null; prompt_text: string | null; response_text: string | null };
function initAi() {
  const prov = (): AiProviderRec => ({ endpoint_url: '', models: [], default_model: '', timeout_ms: 30000, embeddings_model: '' });
<<<<<<< HEAD
  return { access: 'off' as 'off' | 'read' | 'read_write', provider: 'local' as 'local' | 'external', providers: { local: prov(), external: prov() }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, doc_pdf: false, ask: false, ask_memory: false, semantic_index: false, visual_inspection: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [] as string[], retention_days: 365, ask: { max_records: 0, max_answer_chars: 8000, allow_unanchored: true, scope_kinds: [] as string[], temperature: 0.2, system_prompt_extra: '' }, governance: { evaluation: { enabled: true, min_pass_rate: 0.9, max_cases: 20, block_on_fail: false, gate_on_change: true, borderline_margin: 0.1, require_human_review: true, golden_sets: [] }, registry: { enabled: true, require_approved: false, approved_models: [] as string[], blocked_models: [] as string[], entries: [] }, versioning: { enabled: true, prompt_version: 'v1', agent_version: 'v1', prompt_versions: [] }, analytics: { enabled: true, group_by: 'feature' as const, alert_error_rate: 0, alert_daily_cost: 0, alert_latency_p95_ms: 0, alert_min_calls: 1 }, feedback: { enabled: true, require_reason_for_negative: true, min_rating_count: 1, allow_correction: true, feed_eval: true, retention_days: 365 }, observability: { enabled: true, sample_rate: 1, include_prompt_hash: false }, knowledge: { enabled: true, allowed_source_kinds: [] as string[], blocked_source_kinds: [] as string[], require_sources: true, require_approved_source: false, block_stale: true, deindex_on_expiry: true, citation_freshness: true, stale_after_days: 90, sources: [] }, routing: { enabled: true, strategy: 'configured' as const, fallback_chain: ['local', 'external'] as ('local' | 'external')[], max_attempts: 2, sensitive_local_only: true, rules: [] }, capabilities: { enabled: true, enforced: true, switches: { qc: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, automation: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, operations_manager: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, contracts: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, meetings: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, images: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, scheduling: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, finance: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, training: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, monitoring: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, writing: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false } } }, automation: { enabled: true, mode: 'simulate' as const, max_actions_per_hour: 20, require_approval_high_impact: true, idempotency_required: true } }, memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, context_max_selection: 100, clarification_enabled: true, proposals_enabled: true }, version: 1, updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string; employee_id: string | null }, has_key: { local: false, external: false } };
=======
  return { access: 'off' as 'off' | 'read' | 'read_write', provider: 'local' as 'local' | 'external', providers: { local: prov(), external: prov() }, external_allowed: false, fallback: true, features: { draft_text: false, summarize: false, nl_search: false, data_quality: false, doc_reading: false, doc_pdf: false, ask: false, ask_memory: false, semantic_index: false, visual_inspection: false, report_summary: false, report_anomaly: false, report_variance: false, report_nl_query: false }, per_user_daily: 30, global_daily: 2000, keep_text: false, redact: [] as string[], retention_days: 365, ask: { max_records: 0, max_answer_chars: 8000, allow_unanchored: true, scope_kinds: [] as string[], temperature: 0.2, system_prompt_extra: '' }, governance: { evaluation: { enabled: true, min_pass_rate: 0.9, max_cases: 20, block_on_fail: false, gate_on_change: true, borderline_margin: 0.1, require_human_review: true, golden_sets: [] }, registry: { enabled: true, require_approved: false, approved_models: [] as string[], blocked_models: [] as string[], entries: [] }, versioning: { enabled: true, prompt_version: 'v1', agent_version: 'v1', prompt_versions: [] }, analytics: { enabled: true, group_by: 'feature' as const, alert_error_rate: 0, alert_daily_cost: 0, alert_latency_p95_ms: 0, alert_min_calls: 1 }, feedback: { enabled: true, require_reason_for_negative: true, min_rating_count: 1, allow_correction: true, feed_eval: true, retention_days: 365 }, observability: { enabled: true, sample_rate: 1, include_prompt_hash: false }, knowledge: { enabled: true, allowed_source_kinds: [] as string[], blocked_source_kinds: [] as string[], require_sources: true, require_approved_source: false, block_stale: true, deindex_on_expiry: true, citation_freshness: true, stale_after_days: 90, sources: [] }, routing: { enabled: true, strategy: 'configured' as const, fallback_chain: ['local', 'external'] as ('local' | 'external')[], max_attempts: 2, sensitive_local_only: true, rules: [] }, capabilities: { enabled: true, enforced: true, switches: { qc: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, automation: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, operations_manager: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, contracts: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, meetings: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, images: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, scheduling: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, finance: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, training: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, monitoring: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false }, writing: { enabled: true, approval: 'human' as const, allow_auto_publish: false, allow_delete: false, allow_financial_approval: false } } }, automation: { enabled: true, mode: 'simulate' as const, max_actions_per_hour: 20, require_approval_high_impact: true, idempotency_required: true } }, memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, context_max_selection: 100, clarification_enabled: true, proposals_enabled: true }, version: 1, updated_at: null as string | null, updated_by: null as null | { id: string; display_name: string; employee_id: string | null }, has_key: { local: false, external: false } };
>>>>>>> origin/main
}
/** 0.15.1661: the AI connection and its per-use audit (older saved mock states have none). */
export const aiConfig = () => { const c = (db().aiConfig ??= initAi()); (c.features as Record<string, boolean>).doc_pdf ??= false; (c.features as Record<string, boolean>).ask ??= false; (c.features as Record<string, boolean>).ask_memory ??= false; (c.features as Record<string, boolean>).semantic_index ??= false; (c.features as Record<string, boolean>).visual_inspection ??= false; for (const f of ['report_summary', 'report_anomaly', 'report_variance', 'report_nl_query']) (c.features as Record<string, boolean>)[f] ??= false; for (const k of ['local', 'external'] as const) ((c.providers[k] as Record<string, unknown>).embeddings_model ??= ''); c.ask ??= initAi().ask; c.governance ??= initAi().governance; c.memory ??= initAi().memory; return c; };
export const aiCalls = () => (db().aiCalls ??= [] as AiCallRec[]);
/** 0.15.9734: one mock ask session (ITEM-ASK-MEMORY; owner-only working memory, 24-hour expiry). */
type AiAskTurnRec = { seq: number; question: string; answer: string; sources: { entity: string; id: string; display: string }[]; created_at: string };
export type AiAskSessionRec = { id: string; title: string; created_at: string; updated_at: string; expires_at: string; state?: Record<string, unknown>; turns: AiAskTurnRec[] };
export const aiAskSessions = () => (db().aiAskSessions ??= [] as AiAskSessionRec[]);
/** 0.15.9735: the semantic settings (per-source doors, each off on its own; chunking knobs) and the per-source state (ITEM-ASK-SEMANTIC-INDEX). */
type AiSemanticRec = { sources: { documents: boolean; messages: boolean; mail: boolean; calendar: boolean; dashboards: boolean }; embedding_dim: number; chunk_chars: number; chunk_overlap: number; max_candidates: number; version: number; updated_at: string | null; updated_by: null | { id: string; display_name: string; employee_id: string | null } };
function initAiSemantic(): AiSemanticRec {
  return { sources: { documents: false, messages: false, mail: false, calendar: false, dashboards: false }, embedding_dim: 1536, chunk_chars: 1200, chunk_overlap: 120, max_candidates: 20, version: 1, updated_at: null, updated_by: null };
}
export const aiSemantic = () => (db().aiSemantic ??= initAiSemantic());
type AiSemanticSourceStateRec = { indexed_count: number; last_seen_at: string | null; last_run_at: string | null; last_status: string };
export const aiSemanticState = () => (db().aiSemanticState ??= { document: { indexed_count: 0, last_seen_at: null, last_run_at: null, last_status: 'never' }, message: { indexed_count: 0, last_seen_at: null, last_run_at: null, last_status: 'never' }, mail: { indexed_count: 0, last_seen_at: null, last_run_at: null, last_status: 'never' }, calendar: { indexed_count: 0, last_seen_at: null, last_run_at: null, last_status: 'never' }, dashboard: { indexed_count: 0, last_seen_at: null, last_run_at: null, last_status: 'never' } } as Record<string, AiSemanticSourceStateRec>);
/** 0.15.12234 (ISDP-09): visual-inspection settings and draft rows (human review first). */
type AiVisualRec = { settings: Record<string, unknown>; version: number };
function initAiVisual(): AiVisualRec {
  return { settings: { scope_kinds: ['quality_photo', 'site', 'task', 'kcp'], model: '', max_images: 4, max_image_mb: 10, min_confidence: 0.6, retention_days: 365, draft_ttl_days: 30, daily_cost_cap: 0, cost_per_call: 0, cost_unit: 'USD', allow_external: false, emergency_stop: false, auto_request_on_photo: false, notify_reviewers: true, require_different_reviewer: true, escalation_hours: 48 }, version: 1 };
}
export const aiVisual = () => (db().aiVisual ??= initAiVisual());
export const aiVisualRows = () => (db().aiVisualRows ??= [] as Record<string, unknown>[]);
/** 0.15.97: the login page settings (older saved mock states have none). */
export const loginPage = () => { const c = (db().loginPage ??= initLoginPage()); for (const [k, v] of Object.entries(initLoginCard())) if (!(k in c)) (c as Record<string, unknown>)[k] = v; return c; };
/** 0.15.97: the public door answers only what the signed-out pages render (login_page_public). */
export const loginPagePublic = () => {
  const c = loginPage();
  return {
    announcement: c.announcement_en === '' && c.announcement_ar === '' ? null : { en: c.announcement_en, ar: c.announcement_ar, kind: c.announcement_kind },
    animation: c.animation, default_locale: c.default_locale, support_links: c.support_links,
    ...Object.fromEntries(CARD_KEYS.map((k) => [k, c[k]])),
    frozen: c.frozen && (!c.frozen_until || new Date(c.frozen_until) > new Date()),
    bg_images: c.bg_mode === 'images' ? loginBgSlots().filter((s) => s.enabled).map(({ slot, version, mime }) => ({ slot, version, mime })) : [],
  };
};
/** 0243: the bytes of the identity images (ui_assets); the mock keeps them in memory only. */
const uiAssetBytes = new Map<string, { mime: string; bytes: Uint8Array }>();
export const putUiAssetBytes = (key: string, mime: string, bytes: Uint8Array) => { uiAssetBytes.set(key, { mime, bytes }); };
export const uiAssetBytesOf = (key: string) => uiAssetBytes.get(key);
/** 0.15.41: the identity settings (older saved mock states have none). */
export const identity = () => (db().identity ??= initIdentity());
/** The design a user sees: their own while the admin allows a choice, else the organization default (ui_effective_brand). */
export const effectiveBrand = (stored: Brand | null | undefined): Brand => (identity().allow_user_choice && stored ? stored : identity().default_brand);
/** 0241: the appearance a user sees: their own choices while the admin allows a choice, over the organization defaults (ui_effective_prefs). The dimensions only: a stored ui_prefs may also carry the personal sidebar (0197). */
export const effectivePrefs = (stored: Record<string, unknown> | null | undefined): Record<string, string> => {
  const out: Record<string, string> = { ...identity().defaults };
  if (identity().allow_user_choice && stored) for (const k of Object.keys(APPEARANCE_OPTIONS)) { const v = stored[k]; if (typeof v === 'string') out[k] = v; }
  return out;
};

export function meBody(): Me {
  const v = viewer()!;
  return {
    user: { id: uid(v.employee_id ?? '9999'), display_name: db().profiles?.[v.key]?.display_name ?? v.name, employee_id: v.employee_id, email: db().profiles?.[v.key]?.email ?? v.email, status: v.status, locale: db().profiles?.[v.key]?.locale ?? 'en', theme: db().profiles?.[v.key]?.theme ?? 'light',
      ui_brand: db().profiles?.[v.key]?.ui_brand ?? null, brand: effectiveBrand(db().profiles?.[v.key]?.ui_brand),
      ui_prefs: db().profiles?.[v.key]?.ui_prefs ?? {}, appearance: effectivePrefs(db().profiles?.[v.key]?.ui_prefs), version: db().profiles?.[v.key]?.version ?? 1 },
    assignments: v.key === 'guest' ? [{
      id: uid('8801'), user: { id: uid('9999'), display_name: v.name },
      role: { id: uid('8802'), code: 'GUEST', name_en: 'Guest', name_ar: 'ضيف' },
      permission_level: 'view' as const, region_ids: [1, 3], module_keys: ['sites', 'dashboard', 'reports'],
      profile_ids: ['guest_view'], project_ids: [], valid_from: '2026-11-28T00:00:00Z', valid_to: '2027-01-15T00:00:00Z', is_active_now: true, version: 1,
    }] : [], is_system_admin: v.key === 'pm',
    effective: { grants: [...v.nav.map((m) => ({ module_key: m, action: 'view' as const, region_ids: 'all' as const })), ...(v.key === 'engineer' ? [{ module_key: 'sites', action: 'create' as const, region_ids: 'all' as const }] : []), ...(v.key === 'auditor' ? [{ module_key: 'admin.security_log', action: 'view_security_log' as const, region_ids: 'all' as const }, { module_key: 'audit', action: 'view_audit' as const, region_ids: 'all' as const }] : [])], nav: v.nav, dashboard_tabs: ['pmo', 'cw', 'te'] },
  };
}

/** Level the viewer may act at. PM does both, reviewer only review. */
export const canAct = (kind: 'review' | 'approve') => { const v = viewer(); return !!v && (v.key === 'pm' || (v.key === 'reviewer' && kind === 'review')); };

const inbox = (t: MockTask) => t.state === 'in_review' || t.state === 'in_approval';
export const approvalsFor = () => [...db().tasks, ...Object.values(db().ov)].filter((t) => inbox(t) && canAct(t.level_kind));

/** B14 badge: deleted accounts and deactivated (suspended or disabled) ones keep their tasks. */
export function accountStatus(emp: string): 'active' | 'deactivated' | 'deleted' {
  const a = db().admin;
  if (a.deleted.some((d) => d.employee_id === emp)) return 'deleted';
  const u = a.users.find((x) => x.employee_id === emp);
  return u && (u.status === 'suspended' || u.status === 'disabled') ? 'deactivated' : 'active';
}

/** Ball in court from the live matrix: entry holders until submitted, then the holders of the current level. */
export function ballFor(t: MockTask): BallInCourt {
  const level = t.state === 'in_review' || t.state === 'in_approval' ? t.current_level ?? 2 : t.state === 'approved' ? t.levels_required ?? 3 : 1;
  const kind = level === 1 ? 'entry' : level >= (t.levels_required ?? 3) ? 'approve' : 'review';
  const to = db().admin.reassigned[t.id];
  const holders = to ? [{ kind: 'user' as const, ref_id: uid(to), user_id: uid(to), label: byId(to).name_en, employee_id: to }] : holdersOf(db().matrix, t.stage_code, level, t.levels_required ?? 3);
  return { level, level_kind: kind, holders: holders.map((h) => (h.employee_id ? { ...h, account_status: accountStatus(h.employee_id) } : h)), ...(t.claimed_by ? { claimed_by: t.claimed_by } : {}) };
}

/** Levels after `level 1` the submitter's own seats take over (same person on consecutive levels, B5/B6/B7). */
export function skipPath(t: MockTask, employeeId: string | null | undefined, from = 1) {
  const L = t.levels_required ?? 3, skipped: number[] = [];
  let n = from + 1;
  while (n <= L && employeeId && holdersOf(db().matrix, t.stage_code, n, L).some((a) => a.kind === 'user' && a.employee_id === employeeId)) skipped.push(n++);
  return { skipped, to: n > L ? null : n, final: n > L };
}
export const canEditTask = (t: MockTask) => {
  const v = viewer();
  return !!v && (v.key === 'pm' || holdersOf(db().matrix, t.stage_code, 1).some((a) => a.employee_id === v.employee_id));
};

/** Employee IDs with an absence that covers `day`. */
export const absentOn = (day: string) => new Set(db().admin.absences.filter((a) => a.from_date <= day && day <= a.to_date).map((a) => a.employee_id));

export function toSummary(t: MockTask): TaskSummary {
  const { claimed_by: _cb, actual_start: _as, submitted_by: _s, waiting_since: _w, level_kind: _l, docs: _d, external: _e, entered_by: _b, gen: _g, slots: _sl, steps: _st, comments: _c, locks: _lk, ...rest } = t;
  void [_cb, _as, _s, _w, _l, _d, _e, _b, _g, _sl, _st, _c, _lk];
  const ball = ballFor(t), away = absentOn('2026-10-25');
  const bad = ball.holders.find((h) => h.account_status && h.account_status !== 'active');
  const f2 = timingOf(t);
  return { ...rest, ...f2.task, ball_in_court: { ...ball, ...f2.ball }, ...(bad ? { holder_account_status: bad.account_status } : {}), lock_reasons: t.state === 'locked' ? (t.locks ?? []) : [], holder_absent: rest.holder_absent || (ball.holders.some((h) => !!h.employee_id && away.has(h.employee_id))) };
}

/** F2 (0.15.30): the stale idle limit of the mock (the default of the setting stale_idle_days). */
const MOCK_STALE_AFTER = 2;
const OPEN_STATES = ['open', 'entry', 'in_review', 'in_approval'];

/** F2 (0.15.30): ball since and its working days, the SLA overrun, and the stale flag, derived from the mock task as the API derives them. */
function timingOf(t: MockTask): { task: Pick<TaskSummary, 'sla' | 'idle_working_days' | 'last_activity_at' | 'stale' | 'stale_after_wd'>; ball: Pick<BallInCourt, 'since' | 'held_wd'> } {
  const open = OPEN_STATES.includes(t.state);
  const s = t.sla;
  const clock = !!s && s.measured !== false && s.elapsed_wd != null && s.max_wd != null;
  const sla = s ? { ...s, late_wd: clock ? Math.max(0, s.elapsed_wd! - s.max_wd!) : null, left_wd: clock && t.state !== 'approved' ? Math.max(0, s.max_wd! - s.elapsed_wd!) : null } : s;
  const idle = open ? (t.idle_working_days ?? 0) : null;
  const since = open ? (t.waiting_since ?? null) : null;
  return {
    task: { sla, idle_working_days: idle, last_activity_at: since, stale: idle !== null && idle >= MOCK_STALE_AFTER, stale_after_wd: MOCK_STALE_AFTER },
    ball: { since, held_wd: open ? (t.ball_in_court?.held_wd ?? idle ?? 0) : null },
  };
}

/** F2 (0.15.30): the sla_colour and stale filters of GET /approvals and GET /me/tasks, on summaries. */
export function timingFilter(u: URLSearchParams): (x: TaskSummary) => boolean {
  const colours = u.getAll('sla_colour').flatMap((c) => c.split(',')).filter(Boolean);
  const stale = u.get('stale');
  return (x) => (!colours.length || colours.includes(x.sla?.colour ?? 'none')) && (stale === null || (stale === 'true') === !!x.stale);
}

export function toApproval(t: MockTask): ApprovalItem {
  const slots = slotsOf(t);
  return {
    task: toSummary(t), level_kind: t.level_kind, waiting_since: t.waiting_since, submitted_by: staffRef(byId(t.submitted_by)),
    documents_summary: slots.map((x) => ({ slot_id: x.id, name: x.name_en, status: x.status, file_count: x.files.length })),
  };
}

export const slotsOf = (t: MockTask): DocumentSlot[] =>
  t.slots ?? t.docs.map((d, i) => ({ id: `40000000-0000-4000-8000-00000000000${i}`, doc_code: t.task_code, name_en: d, status: 'in_review' as const, mandatory: true, files: [] }));

function allowed(t: MockTask): TaskDetail['allowed_actions'] {
  const v = viewer();
  if (!v) return [];
  const out: TaskDetail['allowed_actions'] = [{ action: 'comment' }];
  if (t.state === 'open' && canEditTask(t)) out.push({ action: 'start' }, { action: 'edit' });
  else if (t.state === 'entry' && canEditTask(t)) {
    const sp = skipPath(t, v.employee_id);
    const missing = slotsOf(t).some((s) => s.mandatory && (s.status === 'missing' || s.status === 'rejected'));
    out.push({ action: 'edit' }, { action: 'submit', step_up: sp.final, final: sp.final, will_skip_to: sp.to, disabled_reason: missing ? 'mandatory_slots_missing' : null });
  }
  if (inbox(t) && canAct(t.level_kind)) {
    const sp = t.level_kind === 'review' ? skipPath(t, v.employee_id, t.current_level ?? 2) : null;
    out.push({ action: t.level_kind === 'approve' ? 'approve' : 'review', step_up: t.level_kind === 'approve' || !!sp?.final, will_skip_to: sp?.to ?? null, final: sp?.final }, { action: 'reject' });
    // a group level can be taken by one holder; only generated site-grid tasks offer it in the mock
    if (t.gen) out.push({ action: t.claimed_by?.id === uid(v.employee_id ?? '9999') ? 'release' : 'claim' });
  }
  return out;
}

export function toDetail(t: MockTask): TaskDetail {
  const L = t.levels_required ?? 3, m = db().matrix;
  const path = Array.from({ length: L }, (_, k) => {
    const level = k + 1, cur = t.current_level ?? 1, kind = level === 1 ? 'entry' : level === L ? 'approve' : 'review';
    const done = t.state === 'approved' || level < cur || (level === 1 && inbox(t));
    const status = done ? 'done' : level === cur && t.state !== 'locked' ? 'current' : 'pending';
    const next = holdersOf(m, t.stage_code, level + 1, L).map((a) => a.ref_id);
    return {
      level, kind, status, will_skip: level < L && holdersOf(m, t.stage_code, level, L).some((a) => a.kind === 'user' && next.includes(a.ref_id)),
      ...(level === 1 && done ? { acted_by: staffRef(byId(t.entered_by)), acted_at: '2026-10-20T09:00:00Z' } : {}),
    };
  });
  return {
    ...toSummary(t), approval_path: path, slots: slotsOf(t), allowed_actions: allowed(t), workflow_version: 1,
    lock_reasons: t.state === 'locked' ? (t.locks ?? []) : [],
    missing_for_submit: slotsOf(t).filter((s) => s.mandatory && (s.status === 'missing' || s.status === 'rejected')).map((s) => s.name_en),
    planned_start: t.planned_date, actual_start: t.actual_start ?? t.actual_date,
    values: (t as MockTask & { values?: Record<string, unknown> }).values ?? {},
  } as TaskDetail;
}

export { STAFF };
export type { MockTask };

/** 0.15.1631 (N-108, block part): the sign-in block, in memory, off by default. */
export const sblock: { enabled: boolean; text_en: string; text_ar: string; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, text_en: '', text_ar: '', version: 1, updated_at: null, updated_by: null };
