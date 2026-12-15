/**
 * KCP and Smart QC control points (ISDP-05) on the existing field-form /
 * visit-checklist carrier (1507) and the existing Quality register
 * (qc/itp/snag/ncr, NCR/CAPA on main). No parallel register or engine:
 * a control point is a `check` field of a field-form template carrying a
 * `qc` setting; its photo is mandatory for every point, pass or fail;
 * a failed point raises the configured Snag and/or NCR/CAPA follow-up;
 * approval is per point by somebody other than the executor.
 */
export type QcKind = 'kcp' | 'smart_qc';
export type QcSeverity = 'critical' | 'major' | 'minor';
export type QcOnFail = 'none' | 'snag' | 'ncr' | 'snag_ncr';

export interface QcPointSetting {
  kind: QcKind;
  severity: QcSeverity;
  on_fail: QcOnFail;
  /** A failed (or still pending) blocking point blocks acceptance. */
  blocking: boolean;
}

export interface QcFormSettings {
  enabled: boolean;
  /** Approver must differ from the executor (default true, cannot be
   *  relaxed for a critical point). */
  independent_approver: boolean;
  /** Require a linked task / work order / acceptance record on submit. */
  require_task: boolean;
  require_work_order: boolean;
  require_acceptance: boolean;
  /** Days a pending point may wait before it is overdue in reports. */
  decision_sla_days: number;
  ai_draft_enabled: boolean;
  notify_on_submit: boolean;
  notify_on_decision: boolean;
}

export const QC_FORM_SEED: QcFormSettings = {
  enabled: true, independent_approver: true,
  require_task: false, require_work_order: false, require_acceptance: false,
  decision_sla_days: 3, ai_draft_enabled: false,
  notify_on_submit: true, notify_on_decision: true,
};

export function qcFormSettings(section: unknown): QcFormSettings {
  const o = section && typeof section === 'object' && !Array.isArray(section)
    ? (section as Record<string, unknown>) : {};
  const b = (k: keyof QcFormSettings) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : (QC_FORM_SEED[k] as boolean));
  const sla = typeof o.decision_sla_days === 'number' && Number.isFinite(o.decision_sla_days)
    ? Math.min(365, Math.max(0, Math.round(o.decision_sla_days))) : QC_FORM_SEED.decision_sla_days;
  return {
    enabled: b('enabled'), independent_approver: b('independent_approver'),
    require_task: b('require_task'), require_work_order: b('require_work_order'),
    require_acceptance: b('require_acceptance'), decision_sla_days: sla,
    ai_draft_enabled: b('ai_draft_enabled'),
    notify_on_submit: b('notify_on_submit'), notify_on_decision: b('notify_on_decision'),
  };
}

export interface QcField {
  key: string; type: string; required: boolean;
  photo?: 'none' | 'optional' | 'required'; qc?: QcPointSetting;
}

export const isQcPoint = (f: QcField): boolean => f.type === 'check' && !!f.qc;

/** Template verdict: a control point is a check item, always answered,
 *  always with a mandatory photo; a quality form needs at least one. */
export function qcTemplateErrors(fields: QcField[], settings: QcFormSettings): string[] {
  const errs: string[] = [];
  const points = fields.filter((f) => f.qc);
  for (const f of points) {
    if (f.type !== 'check') errs.push(`qc_point_not_check:${f.key}`);
    if (f.photo !== 'required') errs.push(`qc_photo_not_required:${f.key}`);
    if (!f.required) errs.push(`qc_point_not_required:${f.key}`);
    if (!['kcp', 'smart_qc'].includes(f.qc!.kind)) errs.push(`qc_kind_invalid:${f.key}`);
    if (!['critical', 'major', 'minor'].includes(f.qc!.severity)) errs.push(`qc_severity_invalid:${f.key}`);
    if (!['none', 'snag', 'ncr', 'snag_ncr'].includes(f.qc!.on_fail)) errs.push(`qc_on_fail_invalid:${f.key}`);
    if (f.qc!.severity === 'critical' && f.qc!.on_fail === 'none') errs.push(`qc_critical_needs_followup:${f.key}`);
  }
  if (settings.enabled && points.length === 0) errs.push('qc_no_control_points');
  return errs;
}

export interface QcLinks {
  task_id?: string | null;
  work_order_ref?: string | null;
  acceptance_record_id?: string | null;
}

export function qcLinkErrors(settings: QcFormSettings, links: QcLinks): string[] {
  const errs: string[] = [];
  if (settings.require_task && !links.task_id) errs.push('qc_task_required');
  if (settings.require_work_order && !(links.work_order_ref ?? '').trim()) errs.push('qc_work_order_required');
  if (settings.require_acceptance && !links.acceptance_record_id) errs.push('qc_acceptance_required');
  return errs;
}

export interface QcPointResult {
  key: string; kind: QcKind; severity: QcSeverity; blocking: boolean;
  result: 'pass' | 'fail'; photo: boolean;
  followup: QcOnFail; status: 'pending';
}

export interface QcEvaluation {
  points: QcPointResult[];
  failed: string[];
  /** Acceptance stays blocked while a blocking point failed or is pending. */
  acceptance_blocked: boolean;
  followups: { key: string; action: 'snag' | 'ncr' }[];
}

/** Every control point must be answered pass/fail and carry its photo,
 *  pass or fail. Returns the evaluation, or the error list. */
export function evaluateQc(
  fields: QcField[], answers: Record<string, unknown>, photoKeys: string[],
): { errors: string[]; evaluation: QcEvaluation | null } {
  const errors: string[] = [];
  const points: QcPointResult[] = [];
  for (const f of fields.filter(isQcPoint)) {
    const v = answers[f.key];
    if (typeof v !== 'boolean') { errors.push(`qc_answer_required:${f.key}`); continue; }
    const photo = photoKeys.includes(f.key);
    if (!photo) errors.push(`qc_photo_required:${f.key}`);
    points.push({
      key: f.key, kind: f.qc!.kind, severity: f.qc!.severity, blocking: f.qc!.blocking,
      result: v ? 'pass' : 'fail', photo,
      followup: v ? 'none' : f.qc!.on_fail, status: 'pending',
    });
  }
  if (errors.length) return { errors, evaluation: null };
  const failed = points.filter((p) => p.result === 'fail').map((p) => p.key);
  const followups: QcEvaluation['followups'] = [];
  for (const p of points) {
    if (p.followup === 'snag' || p.followup === 'snag_ncr') followups.push({ key: p.key, action: 'snag' });
    if (p.followup === 'ncr' || p.followup === 'snag_ncr') followups.push({ key: p.key, action: 'ncr' });
  }
  return {
    errors,
    evaluation: {
      points, failed, followups,
      acceptance_blocked: points.some((p) => p.blocking),
    },
  };
}

export interface QcDecisionInput {
  executor_id: string; approver_id: string;
  point: { key: string; result: 'pass' | 'fail'; severity: QcSeverity; status: string };
  decision: 'approve' | 'reject'; note?: string | null;
  settings: QcFormSettings;
}

/** Per-point approve/reject: separation of executor and approver (always
 *  for a critical point), a failed point is never approved, a rejection
 *  needs a note, a decided point is not decided again. */
export function qcDecisionErrors(d: QcDecisionInput): string[] {
  const errs: string[] = [];
  if (!d.approver_id) errs.push('qc_approver_required');
  if ((d.settings.independent_approver || d.point.severity === 'critical')
      && d.approver_id && d.approver_id === d.executor_id) errs.push('qc_self_approval_forbidden');
  if (d.point.status !== 'pending') errs.push('qc_already_decided');
  if (d.decision === 'approve' && d.point.result === 'fail') errs.push('qc_failed_point_not_approvable');
  if (d.decision === 'reject' && !(d.note ?? '').trim()) errs.push('qc_rejection_note_required');
  return errs;
}

export interface QcPointState {
  key: string; kind: QcKind; severity: QcSeverity; blocking: boolean;
  result: 'pass' | 'fail'; status: 'pending' | 'approved' | 'rejected';
  submitted_at?: string | null;
}

/** Overall state of one submission and whether acceptance may proceed. */
export function qcOverall(points: QcPointState[]): {
  state: 'pending' | 'approved' | 'rejected'; acceptance_blocked: boolean;
} {
  if (points.some((p) => p.status === 'rejected' || p.result === 'fail')) {
    return { state: points.some((p) => p.status === 'pending') ? 'pending' : 'rejected', acceptance_blocked: points.some((p) => p.blocking && p.status !== 'approved') };
  }
  if (points.length && points.every((p) => p.status === 'approved')) {
    return { state: 'approved', acceptance_blocked: false };
  }
  return { state: 'pending', acceptance_blocked: points.some((p) => p.blocking && p.status !== 'approved') };
}

/** Dashboard/report aggregate over point states (live readings only). */
export function qcReport(points: QcPointState[], todayIso: string, slaDays: number) {
  const by = (fn: (p: QcPointState) => boolean) => points.filter(fn).length;
  const today = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  const overdue = points.filter((p) => p.status === 'pending' && p.submitted_at
    && today - Date.parse(p.submitted_at) > slaDays * 86400000).length;
  return {
    total: points.length,
    kcp: by((p) => p.kind === 'kcp'), smart_qc: by((p) => p.kind === 'smart_qc'),
    pass: by((p) => p.result === 'pass'), fail: by((p) => p.result === 'fail'),
    pending: by((p) => p.status === 'pending'),
    approved: by((p) => p.status === 'approved'), rejected: by((p) => p.status === 'rejected'),
    critical_failed: by((p) => p.severity === 'critical' && p.result === 'fail'),
    blocking_open: by((p) => p.blocking && p.status !== 'approved'),
    overdue_pending: overdue,
    pass_rate: points.length ? Math.round((by((p) => p.result === 'pass') / points.length) * 1000) / 10 : null,
  };
}

/** AI/Ask draft only: a governed summary draft of the failed points.
 *  It never approves, rejects, closes a Snag or an NCR/CAPA. */
export function qcAiDraft(points: QcPointState[], enabled: boolean): { draft: boolean; text: string } | null {
  if (!enabled) return null;
  const failed = points.filter((p) => p.result === 'fail');
  const lines = failed.map((p) => `- ${p.key} (${p.kind}, ${p.severity}): failed, photo evidence attached, follow-up and independent decision required.`);
  return {
    draft: true,
    text: failed.length
      ? `Draft quality summary (not a decision): ${failed.length} control point(s) failed.\n${lines.join('\n')}`
      : 'Draft quality summary (not a decision): all control points passed; independent approval is still required.',
  };
}
