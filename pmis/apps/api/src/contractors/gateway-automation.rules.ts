/**
 * Contractors/vendors gateway — carrier 3: automation, settings, acceptance.
 *
 * This module is the ONE rule book the gateway carriers share. It owns no
 * store, no queue and no cron: every event leaves through the existing
 * orchestration intake (`automation_emit_event`, 4297/4298) whose outbox
 * owns dedupe, ordering, retry and dead-letter, and every setting is
 * declared in `settings_registry` and written through the one
 * settings-engine door (9640). Reminder/escalation planning is a pure
 * function the existing Automation Tower scan and the daily automation
 * job evaluate; no gateway-specific scheduler exists.
 *
 * Activation lock: every switch below ships OFF. Nothing here fires,
 * freezes, revokes or routes until an admin turns the master switch on
 * in Settings (reason + step-up, audited by the settings engine).
 */

/** The closed event catalogue of the gateway. One occurrence = one event. */
export const GATEWAY_EVENTS = [
  'assignment_created', // إسناد
  'assignment_due', // استحقاق
  'assignment_overdue', // تأخر
  'submission_delivered', // تسليم
  'submission_accepted', // قبول
  'submission_rejected', // رفض
  'document_uploaded', // رفع مستند
  'date_suggested', // اقتراح تاريخ
  'date_approved', // اعتماد التاريخ
  'access_expiring', // انتهاء الوصول (تنبيه قبل الانتهاء)
  'access_locked', // قفل
  'assignment_cancelled', // إلغاء
  'company_suspended', // إيقاف شركة
] as const;
export type GatewayEvent = (typeof GATEWAY_EVENTS)[number];

/** Specializations a gateway assignment/submission can carry. */
export const GATEWAY_SPECIALIZATIONS = [
  'qc', 'acceptance', 'snag', 'cw', 'te', 'financial', 'ipc', 'general',
] as const;
export type GatewaySpecialization = (typeof GATEWAY_SPECIALIZATIONS)[number];

export interface GatewaySubject {
  company_id: string;
  assignment_id?: string;
  submission_id?: string;
  document_id?: string;
  project_id?: string;
  site_id?: string;
  specialization: GatewaySpecialization;
  /** Sensitive work (safety, energisation, acceptance of record) routes to QA. */
  sensitive?: boolean;
  /** The version this occurrence belongs to; a resubmission is a new occurrence. */
  version?: number;
  /** Business instant the occurrence is about (due date, expiry, ...), ISO. */
  at?: string;
  actor_company_id?: string;
}

/**
 * Canonical occurrence key: layer-free identity of ONE real occurrence.
 * The same occurrence emitted by the portal door and again by an internal
 * engine (different source words) collapses to one outbox row and one
 * fire, exactly as 4297 defines for every other engine.
 */
export function gatewayOccurrenceKey(event: GatewayEvent, s: GatewaySubject): string {
  const target = s.submission_id ?? s.assignment_id ?? s.document_id ?? s.company_id;
  const parts = ['contractors_gateway', event, s.company_id, target];
  if (s.version !== undefined) parts.push(`v${s.version}`);
  if (s.at !== undefined) parts.push(s.at[10] === '+' ? s.at : s.at.slice(0, 10)); // date, or date+escN for escalations
  return parts.join(':').slice(0, 200);
}

/**
 * Echo guard: an event caused by the gateway's own automation (a routed
 * notification, a reminder, an escalation) must never re-enter as a new
 * gateway occurrence, and a company can never emit an event about another
 * company. Returns the refusal reason, or null when the emit is clean.
 */
export function gatewayEchoRefusal(
  event: string,
  s: GatewaySubject,
  origin: string,
): string | null {
  if (origin === 'contractors_gateway_automation') return 'echo: automation output is not an occurrence';
  if (!(GATEWAY_EVENTS as readonly string[]).includes(event)) return `unknown gateway event: ${event}`;
  if (!s.company_id) return 'company_id is required';
  if (s.actor_company_id && s.actor_company_id !== s.company_id) {
    return 'isolation: a company cannot emit events about another company';
  }
  return null;
}

/**
 * Automatic routing by specialization (Ahmed's rule, carrier 3):
 * QC / Acceptance / Snag -> QC_GENERAL; sensitive work -> QA_ASSURANCE
 * (it wins over the specialization route); CW dates -> CW_TL; TE dates
 * -> TE_TL; financial / IPC -> FIN_ADVISOR + PM. Date events route by
 * their stream (cw/te), everything else by specialization. Role codes
 * only: the existing audience resolver turns a code into its current
 * holders, narrowed to the record's region, so nobody is hard-coded.
 */
export function gatewayRouteRoles(event: GatewayEvent, s: GatewaySubject): string[] {
  if (s.sensitive) return ['QA_ASSURANCE'];
  const dateEvent = event === 'date_suggested' || event === 'date_approved';
  switch (s.specialization) {
    case 'qc':
    case 'acceptance':
    case 'snag':
      return ['QC_GENERAL'];
    case 'cw':
      return dateEvent || event === 'assignment_due' || event === 'assignment_overdue'
        ? ['CW_TL'] : ['CW_TL'];
    case 'te':
      return ['TE_TL'];
    case 'financial':
    case 'ipc':
      return ['FIN_ADVISOR', 'PM'];
    default:
      return ['PM'];
  }
}

/** Subject handed to the one intake: relations + routing, never payloads/secrets. */
export function gatewayEventSubject(event: GatewayEvent, s: GatewaySubject) {
  return {
    occurrence_key: gatewayOccurrenceKey(event, s),
    target: s.submission_id ?? s.assignment_id ?? s.company_id,
    company_id: s.company_id,
    assignment_id: s.assignment_id ?? null,
    submission_id: s.submission_id ?? null,
    document_id: s.document_id ?? null,
    project_id: s.project_id ?? null,
    site_id: s.site_id ?? null,
    specialization: s.specialization,
    sensitive: s.sensitive === true,
    route_roles: gatewayRouteRoles(event, s),
    label_en: `Contractors gateway: ${event.replace(/_/g, ' ')}`,
    label_ar: `بوابة المقاولين: ${event}`,
    link: '/contractors/gateway',
  };
}

/* ------------------------------------------------------------------ */
/* Rejection loop: the previous version is preserved, never overwritten */
/* ------------------------------------------------------------------ */

export interface SubmissionVersion {
  version: number;
  state: 'open' | 'delivered' | 'accepted' | 'rejected';
  delivered_at?: string;
  decided_at?: string;
  rejection_reason?: string;
}

export interface RejectionOutcome {
  /** Every earlier version, untouched and readable (audit + diff). */
  history: SubmissionVersion[];
  /** The reopened working version the company edits and redelivers. */
  reopened: SubmissionVersion;
  event: 'submission_rejected';
}

/**
 * Rejecting a delivered submission keeps the rejected version exactly as
 * delivered (with the mandatory reason stamped on it) and reopens a new
 * working version. A rejection without a reason is refused; accepting or
 * rejecting anything but the current delivered version is refused, so a
 * stale decision can never rewrite history.
 */
export function rejectSubmission(
  versions: readonly SubmissionVersion[],
  reason: string,
  nowIso: string,
): RejectionOutcome {
  const clean = reason.trim();
  if (clean.length < 3) throw new Error('rejection_reason_required');
  const current = versions[versions.length - 1];
  if (!current || current.state !== 'delivered') throw new Error('only_a_delivered_version_can_be_rejected');
  const rejected: SubmissionVersion = {
    ...current, state: 'rejected', decided_at: nowIso, rejection_reason: clean,
  };
  return {
    history: [...versions.slice(0, -1), rejected],
    reopened: { version: current.version + 1, state: 'open' },
    event: 'submission_rejected',
  };
}

/* ------------------------------------------------------------------ */
/* Reminder + escalation planning (evaluated by the Tower/daily job)   */
/* ------------------------------------------------------------------ */

export interface DueAssignment {
  assignment_id: string;
  company_id: string;
  specialization: GatewaySpecialization;
  sensitive?: boolean;
  due_at: string; // ISO date
  state: 'open' | 'delivered' | 'accepted' | 'cancelled' | 'locked';
  access_expires_at?: string;
}

export interface PlannedNotice {
  event: GatewayEvent;
  subject: GatewaySubject;
  route_roles: string[];
  occurrence_key: string;
}

const DAY = 86_400_000;
const dayDiff = (fromIso: string, toIso: string) =>
  Math.floor((Date.parse(toIso.slice(0, 10)) - Date.parse(fromIso.slice(0, 10))) / DAY);

/**
 * One planning pass over open assignments: a due reminder inside the
 * configured window, an overdue notice once, an escalation when the
 * overdue age crosses the configured threshold, and an access-expiry
 * alert inside its window. Idempotent by occurrence key: planning the
 * same day twice yields the same keys, so the outbox fires each once.
 * Terminal states (accepted/cancelled/locked) plan nothing.
 */
export function planGatewayNotices(
  rows: readonly DueAssignment[],
  todayIso: string,
  cfg: GatewaySettings,
): PlannedNotice[] {
  if (!cfg.enabled) return [];
  const out: PlannedNotice[] = [];
  const push = (event: GatewayEvent, r: DueAssignment, at: string) => {
    const subject: GatewaySubject = {
      company_id: r.company_id, assignment_id: r.assignment_id,
      specialization: r.specialization, sensitive: r.sensitive, at,
    };
    out.push({
      event, subject,
      route_roles: gatewayRouteRoles(event, subject),
      occurrence_key: gatewayOccurrenceKey(event, subject),
    });
  };
  for (const r of rows) {
    if (r.state !== 'open') continue;
    const untilDue = dayDiff(todayIso, r.due_at);
    if (untilDue >= 0 && untilDue <= cfg.reminder_days_before_due) {
      push('assignment_due', r, r.due_at);
    } else if (untilDue < 0) {
      push('assignment_overdue', r, r.due_at);
      if (-untilDue >= cfg.escalation_days_after_due) {
        // Escalation is the overdue occurrence routed one level up: the
        // PM joins the specialization route; same occurrence identity
        // family, distinct key so it fires once at the threshold.
        const subject: GatewaySubject = {
          company_id: r.company_id, assignment_id: r.assignment_id,
          specialization: r.specialization, sensitive: r.sensitive,
          at: `${r.due_at.slice(0, 10)}+esc${cfg.escalation_days_after_due}`,
        };
        const roles = [...new Set([...gatewayRouteRoles('assignment_overdue', subject), 'PM'])];
        out.push({
          event: 'assignment_overdue', subject, route_roles: roles,
          occurrence_key: gatewayOccurrenceKey('assignment_overdue', subject),
        });
      }
    }
    if (r.access_expires_at && cfg.access_expiry_alert_days > 0) {
      const untilExpiry = dayDiff(todayIso, r.access_expires_at);
      if (untilExpiry >= 0 && untilExpiry <= cfg.access_expiry_alert_days) {
        push('access_expiring', r, r.access_expires_at);
      }
    }
  }
  // One notice per occurrence, however many rows repeat it.
  return [...new Map(out.map((n) => [n.occurrence_key, n])).values()];
}

/* ------------------------------------------------------------------ */
/* Settings: declared in settings_registry, written by settings-engine */
/* ------------------------------------------------------------------ */

export interface GatewaySettings {
  /** Master activation switch. OFF until an admin activates the gateway. */
  enabled: boolean;
  /** What unlocks a locked portal account: manual admin action, a new PO, or a paid IPC. */
  unlock_trigger: 'manual' | 'po_issued' | 'ipc_paid';
  auto_freeze_on_po_close: boolean;
  auto_revoke_when_no_active_po: boolean;
  require_gps_for_qc_photos: boolean;
  /** Days before access expiry to alert; 0 disables the alert. */
  access_expiry_alert_days: number;
  reminder_days_before_due: number;
  escalation_days_after_due: number;
  rejection_requires_reason: boolean;
  sensitive_requires_qa: boolean;
}

/** Shipped defaults: everything OFF / manual until activation. */
export const GATEWAY_SETTINGS_DEFAULTS: GatewaySettings = {
  enabled: false,
  unlock_trigger: 'manual',
  auto_freeze_on_po_close: false,
  auto_revoke_when_no_active_po: false,
  require_gps_for_qc_photos: false,
  access_expiry_alert_days: 0,
  reminder_days_before_due: 3,
  escalation_days_after_due: 7,
  rejection_requires_reason: true,
  sensitive_requires_qa: true,
};

/** Registry keys (one declaration per key, migration 999691). */
export const GATEWAY_SETTING_KEYS = {
  enabled: 'portal.enabled',
  unlock_trigger: 'portal.unlock_trigger',
  auto_freeze_on_po_close: 'portal.auto_freeze_on_po_close',
  auto_revoke_when_no_active_po: 'portal.auto_revoke_when_no_active_po',
  require_gps_for_qc_photos: 'portal.require_gps_for_qc_photos',
  access_expiry_alert_days: 'portal.access_expiry_alert_days',
  reminder_days_before_due: 'portal.reminder_days_before_due',
  escalation_days_after_due: 'portal.escalation_days_after_due',
  rejection_requires_reason: 'portal.rejection_requires_reason',
  sensitive_requires_qa: 'portal.sensitive_requires_qa',
} as const;

/** Merge stored/partial values over the shipped defaults; unknown keys dropped, numbers clamped. */
export function normalizeGatewaySettings(raw: unknown): GatewaySettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const bool = (k: keyof GatewaySettings) =>
    (typeof v[k] === 'boolean' ? (v[k] as boolean) : (GATEWAY_SETTINGS_DEFAULTS[k] as boolean));
  const int = (k: keyof GatewaySettings, lo: number, hi: number) => {
    const n = typeof v[k] === 'number' ? Math.trunc(v[k] as number) : (GATEWAY_SETTINGS_DEFAULTS[k] as number);
    return Math.min(hi, Math.max(lo, n));
  };
  const trigger = v.unlock_trigger;
  return {
    enabled: bool('enabled'),
    unlock_trigger: trigger === 'po_issued' || trigger === 'ipc_paid' ? trigger : 'manual',
    auto_freeze_on_po_close: bool('auto_freeze_on_po_close'),
    auto_revoke_when_no_active_po: bool('auto_revoke_when_no_active_po'),
    require_gps_for_qc_photos: bool('require_gps_for_qc_photos'),
    access_expiry_alert_days: int('access_expiry_alert_days', 0, 90),
    reminder_days_before_due: int('reminder_days_before_due', 0, 30),
    escalation_days_after_due: int('escalation_days_after_due', 1, 90),
    rejection_requires_reason: bool('rejection_requires_reason'),
    sensitive_requires_qa: bool('sensitive_requires_qa'),
  };
}

/* ------------------------------------------------------------------ */
/* Acceptance guards the portal doors enforce (carrier 3 test surface) */
/* ------------------------------------------------------------------ */

export interface GatewayActor {
  company_id: string;
  company_state: 'active' | 'suspended' | 'frozen';
  assignment_ids: readonly string[];
}

/** Fields a company may never write through the portal (internal/financial truth). */
export const GATEWAY_FORBIDDEN_FIELDS = [
  'approved_amount', 'ipc_amount', 'budget', 'internal_cost', 'margin',
  'score', 'rating', 'state', 'accepted_by', 'route_roles', 'company_id',
] as const;

export type GuardRefusal =
  | 'company_suspended' | 'company_frozen' | 'not_assigned'
  | 'cross_company' | 'forbidden_field' | 'invalid_date'
  | 'infected_file' | 'gps_required' | 'gateway_off';

/**
 * The one acceptance decision for a portal write. Order matters and is
 * fail-closed: gateway off, suspended/frozen company, cross-company
 * target, unassigned work, forbidden fields, impossible dates and
 * infected files are each refused with their own reason; nothing is
 * partially applied. `scan` is the existing file-scan verdict.
 */
export function gatewayWriteRefusal(input: {
  cfg: GatewaySettings;
  actor: GatewayActor;
  target_company_id: string;
  assignment_id?: string;
  fields?: Record<string, unknown>;
  suggested_date?: string;
  todayIso: string;
  file?: { scan: 'clean' | 'infected' | 'pending'; gps?: { lat: number; lng: number } | null; is_qc_photo?: boolean };
}): GuardRefusal | null {
  if (!input.cfg.enabled) return 'gateway_off';
  if (input.actor.company_state === 'suspended') return 'company_suspended';
  if (input.actor.company_state === 'frozen') return 'company_frozen';
  if (input.target_company_id !== input.actor.company_id) return 'cross_company';
  if (input.assignment_id && !input.actor.assignment_ids.includes(input.assignment_id)) return 'not_assigned';
  const fields = input.fields ?? {};
  if (GATEWAY_FORBIDDEN_FIELDS.some((f) => f in fields)) return 'forbidden_field';
  if (input.suggested_date !== undefined) {
    const d = input.suggested_date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)) || dayDiff(input.todayIso, d) < 0) {
      return 'invalid_date';
    }
  }
  if (input.file) {
    if (input.file.scan !== 'clean') return 'infected_file';
    if (input.file.is_qc_photo && input.cfg.require_gps_for_qc_photos && !input.file.gps) return 'gps_required';
  }
  return null;
}
