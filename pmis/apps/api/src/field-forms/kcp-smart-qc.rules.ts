/**
 * KCP and Smart QC control points (ISDP-05) on the existing field-form /
 * visit-checklist carrier (1507) and the existing Quality register
 * (qc/itp/snag/ncr, NCR/CAPA on main). No parallel register or engine:
 * a control point is a `check` field of a field-form template carrying a
 * `qc` setting; its photo is mandatory for every point, pass or fail;
 * a failed point creates the configured Snag and/or NCR record at once,
 * in the same transaction as the submission, and the point links to it;
 * approval is per point by somebody other than the executor.
 */
export type QcKind = 'kcp' | 'smart_qc';
export type QcSeverity = 'critical' | 'major' | 'minor';
export type QcOnFail = 'none' | 'snag' | 'ncr' | 'snag_ncr';

export interface QcMeasurementSetting {
  unit: string;
  /** Acceptance limits: a measurement outside [min, max] fails the point. */
  min?: number | null;
  max?: number | null;
  required: boolean;
}

export type QcSnagScope = 'CW' | 'TE';
export type QcNcrStage = 'CW QC' | 'TE QC' | 'CW PAC' | 'CW FAC' | 'TE PAC' | 'TE FAC';
export const QC_NCR_STAGES: QcNcrStage[] = ['CW QC', 'TE QC', 'CW PAC', 'CW FAC', 'TE PAC', 'TE FAC'];

export interface QcPointSetting {
  kind: QcKind;
  severity: QcSeverity;
  on_fail: QcOnFail;
  /** A failed (or still pending) blocking point blocks acceptance. */
  blocking: boolean;
  /** Optional point: may be left unanswered (a critical point never is).
   *  An answered point always needs its photo, pass or fail. */
  optional?: boolean;
  measurement?: QcMeasurementSetting | null;
  /** A comment is required when the point fails (default true). */
  comment_required_on_fail?: boolean;
  /** Snag follow-up: the code of an active snag type and its stream.
   *  Required when on_fail opens a Snag; the database re-checks that the
   *  type exists, is active and allows the stream, at template save and
   *  again at submit. */
  snag_type_code?: string;
  snag_scope?: QcSnagScope;
  /** NCR follow-up: the Quality register stage of the created NCR record
   *  and its target in days from the failure. Required when on_fail opens
   *  an NCR. */
  ncr_stage?: QcNcrStage;
  ncr_target_days?: number;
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
  /** Sampling: share of non-critical, non-blocking points inspected per
   *  submission (deterministic per submission and point). 100 = all. */
  sample_rate_pct: number;
  /** Acceptance limits for the whole submission. */
  min_pass_rate_pct: number;
  max_critical_failed: number;
  ai_draft_enabled: boolean;
  notify_on_submit: boolean;
  notify_on_decision: boolean;
}

export const QC_FORM_SEED: QcFormSettings = {
  enabled: true, independent_approver: true,
  require_task: false, require_work_order: false, require_acceptance: false,
  decision_sla_days: 3, sample_rate_pct: 100, min_pass_rate_pct: 0,
  max_critical_failed: 0, ai_draft_enabled: false,
  notify_on_submit: true, notify_on_decision: true,
};

export function qcFormSettings(section: unknown): QcFormSettings {
  const o = section && typeof section === 'object' && !Array.isArray(section)
    ? (section as Record<string, unknown>) : {};
  const b = (k: keyof QcFormSettings) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : (QC_FORM_SEED[k] as boolean));
  const sla = typeof o.decision_sla_days === 'number' && Number.isFinite(o.decision_sla_days)
    ? Math.min(365, Math.max(0, Math.round(o.decision_sla_days))) : QC_FORM_SEED.decision_sla_days;
  const pct = (k: 'sample_rate_pct' | 'min_pass_rate_pct') => (typeof o[k] === 'number' && Number.isFinite(o[k])
    ? Math.min(100, Math.max(0, Math.round(o[k] as number))) : QC_FORM_SEED[k]);
  const maxCrit = typeof o.max_critical_failed === 'number' && Number.isFinite(o.max_critical_failed)
    ? Math.min(100, Math.max(0, Math.round(o.max_critical_failed))) : QC_FORM_SEED.max_critical_failed;
  return {
    enabled: b('enabled'), independent_approver: b('independent_approver'),
    require_task: b('require_task'), require_work_order: b('require_work_order'),
    require_acceptance: b('require_acceptance'), decision_sla_days: sla,
    sample_rate_pct: pct('sample_rate_pct'), min_pass_rate_pct: pct('min_pass_rate_pct'),
    max_critical_failed: maxCrit,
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
    if (!f.required && !f.qc!.optional) errs.push(`qc_point_not_required:${f.key}`);
    if (f.qc!.optional && f.qc!.severity === 'critical') errs.push(`qc_critical_not_optional:${f.key}`);
    const m = f.qc!.measurement;
    if (m) {
      if (!m.unit || m.unit.trim().length > 20) errs.push(`qc_measurement_unit:${f.key}`);
      if (m.min != null && m.max != null && m.min > m.max) errs.push(`qc_measurement_limits:${f.key}`);
      if (m.min == null && m.max == null) errs.push(`qc_measurement_limits:${f.key}`);
    }
    if (!['kcp', 'smart_qc'].includes(f.qc!.kind)) errs.push(`qc_kind_invalid:${f.key}`);
    if (!['critical', 'major', 'minor'].includes(f.qc!.severity)) errs.push(`qc_severity_invalid:${f.key}`);
    if (!['none', 'snag', 'ncr', 'snag_ncr'].includes(f.qc!.on_fail)) errs.push(`qc_on_fail_invalid:${f.key}`);
    if (f.qc!.severity === 'critical' && f.qc!.on_fail === 'none') errs.push(`qc_critical_needs_followup:${f.key}`);
    if (f.qc!.on_fail === 'snag' || f.qc!.on_fail === 'snag_ncr') {
      if (!/^[A-Z][A-Z0-9_]{1,30}$/.test(f.qc!.snag_type_code ?? '')) errs.push(`qc_snag_type_required:${f.key}`);
      if (!['CW', 'TE'].includes(f.qc!.snag_scope ?? '')) errs.push(`qc_snag_scope_required:${f.key}`);
    }
    if (f.qc!.on_fail === 'ncr' || f.qc!.on_fail === 'snag_ncr') {
      if (!QC_NCR_STAGES.includes(f.qc!.ncr_stage as QcNcrStage)) errs.push(`qc_ncr_stage_required:${f.key}`);
      if (!Number.isInteger(f.qc!.ncr_target_days) || (f.qc!.ncr_target_days as number) < 0 || (f.qc!.ncr_target_days as number) > 365) errs.push(`qc_ncr_target_days_required:${f.key}`);
    }
  }
  if (settings.enabled && points.length === 0) errs.push('qc_no_control_points');
  return errs;
}

export interface QcLinks {
  task_id?: string | null;
  work_order_ref?: string | null;
  acceptance_record_id?: string | null;
  /** The earlier submission this one reworks, after a rework decision. */
  rework_of_submission_id?: string | null;
}

/** The one sample bucket, identical in the rules and in the database
 *  door (migration 1510): h = h*31 + char over `<seed>:<key>`, bucket
 *  h mod 100. The SQL computes the same polynomial; no hashtext. */
export function qcSampleBucket(seed: string, key: string): number {
  let h = 0;
  const text = `${seed}:${key}`;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 100;
  return h;
}

/** Deterministic sampling of UNANSWERED points: the same submission and
 *  point always sample the same way. Critical and blocking points are
 *  always inspected, and an answered point is always inspected whatever
 *  the rate (evaluateQc), so a failure is never sampled away. */
export function qcSampled(seed: string, key: string, ratePct: number, severity: QcSeverity, blocking: boolean): boolean {
  if (ratePct >= 100 || severity === 'critical' || blocking) return true;
  if (ratePct <= 0) return false;
  return qcSampleBucket(seed, key) < ratePct;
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
  result: 'pass' | 'fail' | 'skipped'; photo: boolean;
  followup: QcOnFail; status: 'pending' | 'skipped';
  measurement: number | null; comment: string | null; sampled: boolean;
}

export interface QcEvaluation {
  points: QcPointResult[];
  failed: string[];
  /** Acceptance stays blocked while a blocking point failed or is pending. */
  acceptance_blocked: boolean;
  followups: { key: string; action: 'snag' | 'ncr' }[];
}

/** Every required control point is answered pass/fail and carries its
 *  photo, pass or fail. An optional point may be skipped; an answered
 *  one follows the same rules. A measurement outside its acceptance
 *  limits fails the point, and a failure takes its comment. Points the
 *  sampling rate leaves out are recorded skipped, never silently lost.
 *  Returns the evaluation, or the error list. */
export function evaluateQc(
  fields: QcField[], answers: Record<string, unknown>, photoKeys: string[],
  settings: QcFormSettings = QC_FORM_SEED, seed = '',
): { errors: string[]; evaluation: QcEvaluation | null } {
  const errors: string[] = [];
  const points: QcPointResult[] = [];
  for (const f of fields.filter(isQcPoint)) {
    const v = answers[f.key];
    // An answered point is always inspected: sampling only ever leaves
    // out an unanswered point, never an answered failure.
    const sampled = typeof v === 'boolean'
      || qcSampled(seed, f.key, settings.sample_rate_pct, f.qc!.severity, f.qc!.blocking);
    const rawMeasurement = answers[`${f.key}__measurement`];
    const measurement = typeof rawMeasurement === 'number' && Number.isFinite(rawMeasurement) ? rawMeasurement : null;
    const rawComment = answers[`${f.key}__comment`];
    const comment = typeof rawComment === 'string' && rawComment.trim() ? rawComment.trim().slice(0, 1000) : null;
    if (!sampled || (typeof v !== 'boolean' && f.qc!.optional)) {
      points.push({
        key: f.key, kind: f.qc!.kind, severity: f.qc!.severity, blocking: f.qc!.blocking,
        result: 'skipped', photo: photoKeys.includes(f.key),
        followup: 'none', status: 'skipped', measurement, comment, sampled,
      });
      continue;
    }
    if (typeof v !== 'boolean') { errors.push(`qc_answer_required:${f.key}`); continue; }
    const photo = photoKeys.includes(f.key);
    if (!photo) errors.push(`qc_photo_required:${f.key}`);
    const m = f.qc!.measurement;
    if (m?.required && measurement === null) errors.push(`qc_measurement_required:${f.key}`);
    const outOfLimits = !!m && measurement !== null
      && ((m.min != null && measurement < m.min) || (m.max != null && measurement > m.max));
    const result = v && !outOfLimits ? 'pass' : 'fail';
    if (result === 'fail' && f.qc!.comment_required_on_fail !== false && !comment) {
      errors.push(`qc_comment_required:${f.key}`);
    }
    points.push({
      key: f.key, kind: f.qc!.kind, severity: f.qc!.severity, blocking: f.qc!.blocking,
      result, photo,
      followup: result === 'pass' ? 'none' : f.qc!.on_fail, status: 'pending',
      measurement, comment, sampled,
    });
  }
  if (errors.length) return { errors, evaluation: null };
  const failed = points.filter((p) => p.result === 'fail').map((p) => p.key);
  const followups: QcEvaluation['followups'] = [];
  for (const p of points) {
    if (p.followup === 'snag' || p.followup === 'snag_ncr') followups.push({ key: p.key, action: 'snag' });
    if (p.followup === 'ncr' || p.followup === 'snag_ncr') followups.push({ key: p.key, action: 'ncr' });
  }
  const inspected = points.filter((p) => p.result !== 'skipped');
  const passRate = inspected.length
    ? (inspected.filter((p) => p.result === 'pass').length / inspected.length) * 100 : 100;
  const criticalFailed = inspected.filter((p) => p.severity === 'critical' && p.result === 'fail').length;
  return {
    errors,
    evaluation: {
      points, failed, followups,
      acceptance_blocked: points.some((p) => p.blocking && p.status === 'pending')
        || passRate < settings.min_pass_rate_pct
        || criticalFailed > settings.max_critical_failed,
    },
  };
}

/** What a failed point creates, from its template setting: the Snag of
 *  the configured type/stream/severity and/or the Quality NCR record of
 *  the configured stage with its target date. The database door creates
 *  both in the submission transaction and links the point to them; a
 *  replay of the submission creates nothing twice. */
export function qcFollowupPlan(
  field: { key: string; label_en?: string; qc?: QcPointSetting }, failedOnIso: string,
): { snag: { snag_type_code: string; scope: QcSnagScope; severity: QcSeverity; title: string } | null;
     ncr: { stage: QcNcrStage; severity: QcSeverity; target_date: string; description: string } | null } {
  const qc = field.qc;
  const label = (field.label_en ?? field.key).trim() || field.key;
  const day = failedOnIso.slice(0, 10);
  const target = new Date(`${day}T00:00:00Z`);
  target.setUTCDate(target.getUTCDate() + (qc?.ncr_target_days ?? 0));
  return {
    snag: qc && (qc.on_fail === 'snag' || qc.on_fail === 'snag_ncr') && qc.snag_type_code && qc.snag_scope
      ? { snag_type_code: qc.snag_type_code, scope: qc.snag_scope, severity: qc.severity,
          title: `${qc.kind === 'kcp' ? 'KCP' : 'Smart QC'} failed: ${label}`.slice(0, 200) }
      : null,
    ncr: qc && (qc.on_fail === 'ncr' || qc.on_fail === 'snag_ncr') && qc.ncr_stage
      ? { stage: qc.ncr_stage, severity: qc.severity, target_date: target.toISOString().slice(0, 10),
          description: `${qc.kind === 'kcp' ? 'KCP' : 'Smart QC'} control point "${label}" (${field.key}) failed; photo evidence is on the field-form submission.` }
      : null,
  };
}

export interface QcDecisionInput {
  executor_id: string; approver_id: string;
  point: { key: string; result: 'pass' | 'fail'; severity: QcSeverity; status: string };
  decision: 'approve' | 'reject' | 'rework'; note?: string | null;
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
  if ((d.decision === 'reject' || d.decision === 'rework') && !(d.note ?? '').trim()) errs.push('qc_rejection_note_required');
  return errs;
}

export interface QcPointState {
  key: string; kind: QcKind; severity: QcSeverity; blocking: boolean;
  result: 'pass' | 'fail' | 'skipped';
  status: 'pending' | 'approved' | 'rejected' | 'rework' | 'skipped';
  submitted_at?: string | null;
  /** The decision SLA pinned in this point's quality snapshot. */
  sla_days?: number | null;
  snag_id?: string | null; ncr_record_id?: string | null;
}

/** Overall state of one submission and whether acceptance may proceed.
 *  Skipped (optional or sampled-out) points never block; a rework point
 *  blocks until a reworked submission is approved. */
export function qcOverall(points: QcPointState[], settings: QcFormSettings = QC_FORM_SEED): {
  state: 'pending' | 'approved' | 'rejected' | 'rework'; acceptance_blocked: boolean;
} {
  const inspected = points.filter((p) => p.result !== 'skipped' && p.status !== 'skipped');
  const passRate = inspected.length
    ? (inspected.filter((p) => p.result === 'pass').length / inspected.length) * 100 : 100;
  const criticalFailed = inspected.filter((p) => p.severity === 'critical' && p.result === 'fail').length;
  const limitsBroken = passRate < settings.min_pass_rate_pct
    || criticalFailed > settings.max_critical_failed;
  const blockingOpen = inspected.some((p) => p.blocking && p.status !== 'approved');
  if (inspected.some((p) => p.status === 'rework')) {
    return { state: 'rework', acceptance_blocked: true };
  }
  if (inspected.some((p) => p.status === 'rejected' || p.result === 'fail')) {
    return {
      state: inspected.some((p) => p.status === 'pending') ? 'pending' : 'rejected',
      acceptance_blocked: blockingOpen || limitsBroken,
    };
  }
  if (inspected.length && inspected.every((p) => p.status === 'approved')) {
    return { state: 'approved', acceptance_blocked: limitsBroken };
  }
  return { state: 'pending', acceptance_blocked: blockingOpen || limitsBroken };
}

/** Dashboard/report aggregate over point states (live readings only). */
export function qcReport(points: QcPointState[], todayIso: string, slaDays = 3) {
  const by = (fn: (p: QcPointState) => boolean) => points.filter(fn).length;
  const today = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  // Delay is per point, against the SLA pinned in its quality snapshot;
  // the argument is only the fallback for a point without one.
  const overdue = points.filter((p) => p.status === 'pending' && p.submitted_at
    && today - Date.parse(p.submitted_at) > (p.sla_days ?? slaDays) * 86400000).length;
  return {
    total: points.length,
    kcp: by((p) => p.kind === 'kcp'), smart_qc: by((p) => p.kind === 'smart_qc'),
    pass: by((p) => p.result === 'pass'), fail: by((p) => p.result === 'fail'),
    pending: by((p) => p.status === 'pending'),
    approved: by((p) => p.status === 'approved'), rejected: by((p) => p.status === 'rejected'),
    rework: by((p) => p.status === 'rework'), skipped: by((p) => p.status === 'skipped'),
    critical_failed: by((p) => p.severity === 'critical' && p.result === 'fail'),
    blocking_open: by((p) => p.blocking && p.status !== 'approved' && p.status !== 'skipped' && p.result !== 'skipped'),
    overdue_pending: overdue,
    snags_created: by((p) => !!p.snag_id), ncrs_created: by((p) => !!p.ncr_record_id),
    pass_rate: by((p) => p.result !== 'skipped')
      ? Math.round((by((p) => p.result === 'pass') / by((p) => p.result !== 'skipped')) * 1000) / 10 : null,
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
