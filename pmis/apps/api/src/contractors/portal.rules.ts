/**
 * Pure rules of the contractors/vendors portal workspace (carrier 2,
 * migration 12730): settings normalization (everything off until activation),
 * date-proposal validation (actual/forecast only, baseline never an input),
 * EntityRelated classification for procurement records, and the offline
 * flush decision the mobile queue and the server guard share. No database
 * access here, so the rules are unit tested on their own.
 */

export interface PortalSettings {
  enabled: boolean;
  tasks_enabled: boolean;
  date_proposals_enabled: boolean;
  documents_enabled: boolean;
  related_enabled: boolean;
  offline_enabled: boolean;
  signed_links_enabled: boolean;
  notify_enabled: boolean;
  require_gps_for_photos: boolean;
  /** IPC lives in the Invoices register (invoice_kind IPC, 999997) and
   * RFI/submittal are registers of the existing register engine (12733);
   * the switches stay default off until activation. */
  ipc_enabled: boolean;
  rfi_enabled: boolean;
  submittal_enabled: boolean;
  signed_link_ttl_minutes: number;
  max_tasks: number;
}

export const PORTAL_DEFAULTS: PortalSettings = {
  enabled: false,
  tasks_enabled: false,
  date_proposals_enabled: false,
  documents_enabled: false,
  related_enabled: false,
  offline_enabled: false,
  signed_links_enabled: false,
  notify_enabled: false,
  require_gps_for_photos: false,
  ipc_enabled: false,
  rfi_enabled: false,
  submittal_enabled: false,
  signed_link_ttl_minutes: 15,
  max_tasks: 500,
};

const BOOL_KEYS = [
  'enabled', 'tasks_enabled', 'date_proposals_enabled', 'documents_enabled', 'related_enabled',
  'offline_enabled', 'signed_links_enabled', 'notify_enabled', 'require_gps_for_photos',
  'ipc_enabled', 'rfi_enabled', 'submittal_enabled',
] as const;

export function normalizePortalSettings(raw: unknown): PortalSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...PORTAL_DEFAULTS };
  for (const k of BOOL_KEYS) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  if (typeof r.signed_link_ttl_minutes === 'number' && Number.isFinite(r.signed_link_ttl_minutes)) {
    out.signed_link_ttl_minutes = Math.min(1440, Math.max(1, Math.trunc(r.signed_link_ttl_minutes)));
  }
  if (typeof r.max_tasks === 'number' && Number.isFinite(r.max_tasks)) {
    out.max_tasks = Math.min(2000, Math.max(1, Math.trunc(r.max_tasks)));
  }
  return out;
}

/** A feature runs only when the portal master switch and its own switch are on. */
export function portalFeatureOn(s: PortalSettings, key: keyof PortalSettings): boolean {
  return s.enabled && s[key] === true;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validation errors of a date proposal; empty = valid. Baseline is not an
 * input at all: a body naming it is refused, so a proposal can never move it. */
export function dateProposalErrors(body: Record<string, unknown>): { path: string; code: string; message: string }[] {
  const errs: { path: string; code: string; message: string }[] = [];
  if ('baseline_date' in body || 'baseline' in body) {
    errs.push({ path: '/baseline_date', code: 'baseline_read_only', message: 'The baseline date is read-only in the portal.' });
  }
  const dates: Record<string, string | null> = {};
  for (const k of ['actual_start', 'actual_date', 'forecast_start', 'forecast_date'] as const) {
    const v = body[k];
    if (v === undefined || v === null || v === '') { dates[k] = null; continue; }
    if (typeof v !== 'string' || !DATE_RE.test(v) || Number.isNaN(Date.parse(v))) {
      errs.push({ path: `/${k}`, code: 'invalid_date', message: `${k} must be a date (YYYY-MM-DD).` });
      dates[k] = null;
    } else dates[k] = v;
  }
  if (!dates.actual_start && !dates.actual_date && !dates.forecast_start && !dates.forecast_date) {
    errs.push({ path: '/', code: 'empty_proposal', message: 'Propose at least one actual or forecast date.' });
  }
  if (dates.actual_start && dates.actual_date && dates.actual_date < dates.actual_start) {
    errs.push({ path: '/actual_date', code: 'before_start', message: 'The actual finish is before the actual start.' });
  }
  if (dates.forecast_start && dates.forecast_date && dates.forecast_date < dates.forecast_start) {
    errs.push({ path: '/forecast_date', code: 'before_start', message: 'The forecast finish is before the forecast start.' });
  }
  if (typeof body.note === 'string' && body.note.length > 1000) {
    errs.push({ path: '/note', code: 'too_long', message: 'The note is at most 1000 characters.' });
  }
  return errs;
}

/**
 * How a related record of the company is named in the workspace. The rows
 * themselves come from EntityRelated only; this only labels them. IPC is an
 * Invoices-register record (invoice_kind IPC) and RFI/submittal are registers
 * of the existing register engine (12733), each gated by its switch in the
 * service (off by default, so such rows are withheld, not shown).
 */
export type RelatedKind = 'po_wo' | 'delivery' | 'invoice' | 'ipc' | 'rfi' | 'submittal' | 'contract' | 'task' | 'snag' | 'register';

export function classifyRelated(group: string, registerKey: string | null, recordType?: string | null, invoiceKind?: string | null): RelatedKind {
  const rt = (recordType ?? '').toLowerCase();
  if (rt === 'ipc' || rt === 'interim_payment_certificate' || (invoiceKind ?? '').toUpperCase() === 'IPC') return 'ipc';
  if (registerKey === 'rfi') return 'rfi';
  if (registerKey === 'submittal') return 'submittal';
  if (rt === 'rfi') return 'rfi';
  if (rt === 'submittal') return 'submittal';
  if (group === 'task') return 'task';
  if (group === 'snag') return 'snag';
  switch (registerKey) {
    case 'procurement': return 'po_wo';
    case 'warehouse': return 'delivery';
    case 'invoices': return 'invoice';
    case 'contract_boq': return 'contract';
    case 'contractors': return rt === 'contract' ? 'contract' : 'register';
    default: return 'register';
  }
}

/** Whether a classified kind may be shown under the current switches. */
export function relatedKindVisible(kind: RelatedKind, s: PortalSettings): boolean {
  if (kind === 'ipc') return portalFeatureOn(s, 'ipc_enabled');
  if (kind === 'rfi') return portalFeatureOn(s, 'rfi_enabled');
  if (kind === 'submittal') return portalFeatureOn(s, 'submittal_enabled');
  return portalFeatureOn(s, 'related_enabled');
}

export type FlushRefusal = 'portal_off' | 'member_suspended' | 'company_suspended' | 'po_wo_ended' | 'not_a_member' | 'no_active_assignment';

export interface FlushState {
  settings: PortalSettings;
  memberStatus: 'active' | 'suspended' | null;
  companySuspended: boolean;
  /** End date (YYYY-MM-DD) of the PO/WO the queued action names, if known. */
  poWoEndedOn?: string | null;
  /** Whether a live assignment with work actually started covers this user
   * (server door portal_flush_guard / portal_task_visible). Company
   * membership alone is never enough; undefined = not known locally, the
   * server decides. */
  hasActiveAssignment?: boolean;
  today: string;
}

/**
 * The offline queue decision, shared by the mobile shell and mirrored by the
 * server door portal_flush_guard: after a suspension or a PO/WO end the queue
 * is NOT flushed; the action stays queued as attention with this reason.
 */
export function flushDecision(state: FlushState): { allowed: true } | { allowed: false; reason: FlushRefusal } {
  if (!portalFeatureOn(state.settings, 'offline_enabled')) return { allowed: false, reason: 'portal_off' };
  if (state.memberStatus === null) return { allowed: false, reason: 'not_a_member' };
  if (state.memberStatus !== 'active') return { allowed: false, reason: 'member_suspended' };
  if (state.companySuspended) return { allowed: false, reason: 'company_suspended' };
  if (state.hasActiveAssignment === false) return { allowed: false, reason: 'no_active_assignment' };
  if (state.poWoEndedOn && state.poWoEndedOn < state.today) return { allowed: false, reason: 'po_wo_ended' };
  return { allowed: true };
}

/** The caller's visible scope from the server door portal_visible_scope():
 * only the tasks and PO/WO orders opened for this user by a live assignment
 * with work actually started (12708 gate applied in 12730). */
export interface PortalVisibleScope {
  task_ids: string[];
  order_ids: string[];
}

export interface RelatedScopeRow {
  group: string;
  kind: RelatedKind;
  id: string;
  task_id?: string | null;
  order_ref?: string | null;
}

/**
 * Isolation of the related-records read: a company row is shown only when
 * it is, or is linked to, a task or PO/WO order in the caller's visible
 * scope. Company membership alone shows nothing -- a same-company user
 * with no live started assignment has an empty scope and sees no task,
 * PO/WO, delivery, invoice or contract row of the company, and a row of
 * an unassigned order/task of the same company stays hidden even when
 * another assignment is open. Site alone never widens the scope.
 */
export function relatedInScope(row: RelatedScopeRow, scope: PortalVisibleScope): boolean {
  const tasks = new Set(scope.task_ids);
  const orders = new Set(scope.order_ids);
  if (row.group === 'task') return tasks.has(row.id);
  if (row.kind === 'po_wo') return orders.has(row.id) || (row.order_ref != null && orders.has(row.order_ref));
  if (row.task_id != null && tasks.has(row.task_id)) return true;
  if (row.order_ref != null && orders.has(row.order_ref)) return true;
  return false;
}

/** The two portal registers of the existing register engine (12733). */
export type PortalRegisterKind = 'rfi' | 'submittal';

/**
 * Shape rules of a portal RFI/submittal submission; empty = valid. The DB
 * door portal_register_submit re-checks membership, the feature switch and
 * the visible scope, and writes the record into the existing register
 * engine (register_records) with the caller's company as external party.
 */
export function portalRegisterErrors(
  kind: PortalRegisterKind,
  body: Record<string, unknown>,
): { path: string; code: string; message: string }[] {
  const errs: { path: string; code: string; message: string }[] = [];
  const text = (k: string, max: number, required: boolean) => {
    const v = body[k];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
      if (required) errs.push({ path: `/${k}`, code: 'required', message: `${k} is required.` });
      return;
    }
    if (typeof v !== 'string' || v.trim().length > max) {
      errs.push({ path: `/${k}`, code: 'invalid', message: `${k} must be text of at most ${max} characters.` });
    }
  };
  text('title', 300, true);
  if (kind === 'rfi') {
    text('question', 4000, true);
    text('discipline', 120, false);
  } else {
    text('description', 4000, true);
    text('spec_ref', 200, false);
    text('revision', 40, false);
  }
  for (const k of ['procurement_record_id', 'task_id', 'site_id'] as const) {
    const v = body[k];
    if (v !== undefined && v !== null && v !== ''
      && (typeof v !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(v))) {
      errs.push({ path: `/${k}`, code: 'invalid', message: `${k} must be a uuid.` });
    }
  }
  const due = body.due_date;
  if (due !== undefined && due !== null && due !== ''
    && (typeof due !== 'string' || !DATE_RE.test(due) || Number.isNaN(Date.parse(due)))) {
    errs.push({ path: '/due_date', code: 'invalid_date', message: 'due_date must be a date (YYYY-MM-DD).' });
  }
  return errs;
}
