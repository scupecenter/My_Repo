import { describe, expect, it } from 'vitest';
import { checkAnswers, checkPhotos, type FieldForm } from '../src/field-forms/field-forms.service';
import {
  evaluateQc, qcAiDraft, qcDecisionErrors, qcFollowupPlan, qcFormSettings, qcLinkErrors, qcSampled,
  qcOverall, qcReport, qcTemplateErrors,
} from '../src/field-forms/kcp-smart-qc.rules';

/** ISDP-05: KCP and Smart QC control points on the field-form checklist carrier. */
const FORM = {
  code: 'kcp_tower', name_en: 'Tower KCP', name_ar: 'نقاط تحكم البرج', enabled: true, signature: false,
  quality: { ...qcFormSettings(undefined), require_task: true, ai_draft_enabled: true },
  fields: [
    { key: 'anchor', label_en: 'Anchor torque', label_ar: '', type: 'check', required: true, options: [], photo: 'required',
      qc: { kind: 'kcp', severity: 'critical', on_fail: 'snag_ncr', blocking: true, comment_required_on_fail: false, snag_type_code: 'TOWER_CW', snag_scope: 'CW', ncr_stage: 'CW QC', ncr_target_days: 14 } },
    { key: 'paint', label_en: 'Paint finish', label_ar: '', type: 'check', required: true, options: [], photo: 'required',
      qc: { kind: 'smart_qc', severity: 'minor', on_fail: 'snag', blocking: false, snag_type_code: 'PAINT_CW', snag_scope: 'CW' } },
  ],
} as unknown as FieldForm;

describe('KCP/Smart QC template', () => {
  it('accepts control points and refuses a point without a mandatory photo or follow-up', () => {
    expect(qcTemplateErrors(FORM.fields, qcFormSettings(FORM.quality))).toEqual([]);
    const bad = FORM.fields.map((f) => ({ ...f, photo: 'optional' as const }));
    expect(qcTemplateErrors(bad, qcFormSettings(FORM.quality))).toContain('qc_photo_not_required:anchor');
    const noFollow = FORM.fields.map((f) => f.key === 'anchor' ? { ...f, qc: { ...f.qc!, on_fail: 'none' as const } } : f);
    expect(qcTemplateErrors(noFollow, qcFormSettings(FORM.quality))).toContain('qc_critical_needs_followup:anchor');
    expect(qcTemplateErrors([], qcFormSettings(undefined))).toContain('qc_no_control_points');
  });

  it('a follow-up needs its creation settings: snag type and stream, NCR stage and target days', () => {
    const bare = FORM.fields.map((f) => ({ ...f, qc: { kind: f.qc!.kind, severity: f.qc!.severity, on_fail: f.qc!.on_fail, blocking: f.qc!.blocking } }));
    const errs = qcTemplateErrors(bare as typeof FORM.fields, qcFormSettings(FORM.quality));
    expect(errs).toContain('qc_snag_type_required:anchor');
    expect(errs).toContain('qc_snag_scope_required:anchor');
    expect(errs).toContain('qc_ncr_stage_required:anchor');
    expect(errs).toContain('qc_ncr_target_days_required:anchor');
    expect(errs).toContain('qc_snag_type_required:paint');
    expect(errs).not.toContain('qc_ncr_stage_required:paint');
  });

  it('plans the records a failure creates: the configured Snag and the NCR with its target date', () => {
    const plan = qcFollowupPlan(FORM.fields[0]!, '2026-12-15T10:00:00Z');
    expect(plan.snag).toEqual({ snag_type_code: 'TOWER_CW', scope: 'CW', severity: 'critical', title: 'KCP failed: Anchor torque' });
    expect(plan.ncr?.stage).toBe('CW QC');
    expect(plan.ncr?.target_date).toBe('2026-12-29');
    const snagOnly = qcFollowupPlan(FORM.fields[1]!, '2026-12-15');
    expect(snagOnly.snag?.snag_type_code).toBe('PAINT_CW');
    expect(snagOnly.ncr).toBeNull();
  });
});

describe('KCP/Smart QC submission', () => {
  it('a failed point is a valid answer but still needs its photo', () => {
    expect(checkAnswers(FORM, { anchor: false, paint: true })).toEqual([]);
    expect(checkPhotos(FORM, { anchor: false, paint: true }, { paint: 'x' }).map((e) => e.path)).toEqual(['/photos/anchor']);
    expect(checkPhotos(FORM, { anchor: false, paint: true }, { anchor: 'x', paint: 'y' })).toEqual([]);
  });

  it('evaluates follow-ups: a critical failure opens Snag and NCR and blocks acceptance', () => {
    const { errors, evaluation } = evaluateQc(FORM.fields, { anchor: false, paint: true }, ['anchor', 'paint']);
    expect(errors).toEqual([]);
    expect(evaluation?.failed).toEqual(['anchor']);
    expect(evaluation?.followups).toEqual([{ key: 'anchor', action: 'snag' }, { key: 'anchor', action: 'ncr' }]);
    expect(evaluation?.acceptance_blocked).toBe(true);
    expect(evaluateQc(FORM.fields, { anchor: true }, ['anchor']).errors).toContain('qc_answer_required:paint');
  });

  it('enforces configured task/work-order/acceptance links', () => {
    expect(qcLinkErrors(qcFormSettings(FORM.quality), {})).toEqual(['qc_task_required']);
    expect(qcLinkErrors(qcFormSettings(FORM.quality), { task_id: 't' })).toEqual([]);
  });
});

describe('KCP/Smart QC decision', () => {
  const point = { key: 'anchor', result: 'pass' as const, severity: 'critical' as const, status: 'pending' };
  it('separates executor and approver, never approves a failure, needs a rejection note', () => {
    const s = qcFormSettings(undefined);
    expect(qcDecisionErrors({ executor_id: 'u1', approver_id: 'u1', point, decision: 'approve', settings: s }))
      .toContain('qc_self_approval_forbidden');
    expect(qcDecisionErrors({ executor_id: 'u1', approver_id: 'u2', point: { ...point, result: 'fail' }, decision: 'approve', settings: s }))
      .toContain('qc_failed_point_not_approvable');
    expect(qcDecisionErrors({ executor_id: 'u1', approver_id: 'u2', point, decision: 'reject', settings: s }))
      .toContain('qc_rejection_note_required');
    expect(qcDecisionErrors({ executor_id: 'u1', approver_id: 'u2', point, decision: 'approve', settings: s })).toEqual([]);
    expect(qcDecisionErrors({ executor_id: 'u1', approver_id: 'u2', point: { ...point, status: 'approved' }, decision: 'approve', settings: s }))
      .toContain('qc_already_decided');
  });

  it('overall state, report aggregate and AI draft (never a decision)', () => {
    const points = [
      { key: 'anchor', kind: 'kcp' as const, severity: 'critical' as const, blocking: true, result: 'fail' as const, status: 'pending' as const, submitted_at: '2026-12-01T00:00:00Z', snag_id: 's1', ncr_record_id: 'n1' },
      { key: 'paint', kind: 'smart_qc' as const, severity: 'minor' as const, blocking: false, result: 'pass' as const, status: 'approved' as const, submitted_at: '2026-12-01T00:00:00Z' },
    ];
    expect(qcOverall(points)).toEqual({ state: 'pending', acceptance_blocked: true });
    const r = qcReport(points, '2026-12-15', 3);
    expect(r).toMatchObject({ total: 2, kcp: 1, smart_qc: 1, fail: 1, critical_failed: 1, overdue_pending: 1, pass_rate: 50, snags_created: 1, ncrs_created: 1 });
    expect(qcAiDraft(points, false)).toBeNull();
    expect(qcAiDraft(points, true)?.text).toContain('not a decision');
  });
});

describe('KCP/Smart QC completion: optional, measurement, sampling, rework', () => {
  const fields = [
    { key: 'anchor', type: 'check', required: true, photo: 'required' as const,
      qc: { kind: 'kcp' as const, severity: 'critical' as const, on_fail: 'snag_ncr' as const, blocking: true,
        measurement: { unit: 'Nm', min: 40, max: 60, required: true }, snag_type_code: 'TOWER_CW', snag_scope: 'CW' as const, ncr_stage: 'CW QC' as const, ncr_target_days: 14 } },
    { key: 'paint', type: 'check', required: false, photo: 'required' as const,
      qc: { kind: 'smart_qc' as const, severity: 'minor' as const, on_fail: 'snag' as const, blocking: false, optional: true, snag_type_code: 'PAINT_CW', snag_scope: 'CW' as const } },
  ];

  it('an optional point may be skipped; a critical point may not be optional', () => {
    expect(qcTemplateErrors(fields, qcFormSettings(undefined))).toEqual([]);
    const bad = fields.map((f) => f.key === 'anchor' ? { ...f, qc: { ...f.qc, optional: true } } : f);
    expect(qcTemplateErrors(bad, qcFormSettings(undefined))).toContain('qc_critical_not_optional:anchor');
    const { errors, evaluation } = evaluateQc(fields,
      { anchor: true, anchor__measurement: 50 }, ['anchor'], qcFormSettings(undefined), 'seed-1');
    expect(errors).toEqual([]);
    expect(evaluation?.points.find((p) => p.key === 'paint')?.result).toBe('skipped');
  });

  it('a measurement outside its limits fails the point and needs its comment', () => {
    const noComment = evaluateQc(fields, { anchor: true, anchor__measurement: 90 }, ['anchor']);
    expect(noComment.errors).toContain('qc_comment_required:anchor');
    const { errors, evaluation } = evaluateQc(fields,
      { anchor: true, anchor__measurement: 90, anchor__comment: 'Over-torqued, rework.' }, ['anchor']);
    expect(errors).toEqual([]);
    expect(evaluation?.failed).toEqual(['anchor']);
    expect(evaluation?.followups).toEqual([{ key: 'anchor', action: 'snag' }, { key: 'anchor', action: 'ncr' }]);
    expect(evaluateQc(fields, { anchor: true }, ['anchor']).errors).toContain('qc_measurement_required:anchor');
  });

  it('sampling is deterministic and never samples out critical or blocking points', () => {
    expect(qcSampled('s', 'paint', 100, 'minor', false)).toBe(true);
    expect(qcSampled('s', 'paint', 0, 'minor', false)).toBe(false);
    expect(qcSampled('s', 'anchor', 0, 'critical', false)).toBe(true);
    expect(qcSampled('s', 'paint', 50, 'minor', false)).toBe(qcSampled('s', 'paint', 50, 'minor', false));
    const settings = { ...qcFormSettings(undefined), sample_rate_pct: 0 };
    // An answered point is always inspected, whatever the rate (the same
    // rule as the database door): sampling never samples an answer away.
    const { evaluation } = evaluateQc(fields,
      { anchor: true, anchor__measurement: 50, paint: true }, ['anchor', 'paint'], settings, 'seed-1');
    expect(evaluation?.points.find((p) => p.key === 'paint'))
      .toMatchObject({ result: 'pass', status: 'pending', sampled: true });
    expect(evaluation?.points.find((p) => p.key === 'anchor')?.result).toBe('pass');
    // Sampling leaves out only an unanswered point, recorded skipped.
    const unanswered = evaluateQc(fields,
      { anchor: true, anchor__measurement: 50 }, ['anchor'], settings, 'seed-1');
    expect(unanswered.errors).toEqual([]);
    expect(unanswered.evaluation?.points.find((p) => p.key === 'paint'))
      .toMatchObject({ result: 'skipped', status: 'skipped', sampled: false });
  });

  it('acceptance limits and rework block acceptance', () => {
    const settings = { ...qcFormSettings(undefined), min_pass_rate_pct: 90 };
    const points = [
      { key: 'a', kind: 'kcp' as const, severity: 'major' as const, blocking: false, result: 'pass' as const, status: 'approved' as const },
      { key: 'b', kind: 'smart_qc' as const, severity: 'minor' as const, blocking: false, result: 'fail' as const, status: 'rejected' as const },
    ];
    expect(qcOverall(points, settings).acceptance_blocked).toBe(true);
    expect(qcOverall([{ ...points[0]!, status: 'rework' as const }], settings))
      .toEqual({ state: 'rework', acceptance_blocked: true });
    const s = qcFormSettings(undefined);
    expect(qcDecisionErrors({
      executor_id: 'u1', approver_id: 'u2',
      point: { key: 'a', result: 'fail', severity: 'major', status: 'pending' },
      decision: 'rework', settings: s,
    })).toContain('qc_rejection_note_required');
    expect(qcDecisionErrors({
      executor_id: 'u1', approver_id: 'u2',
      point: { key: 'a', result: 'fail', severity: 'major', status: 'pending' },
      decision: 'rework', note: 'Redo the torque.', settings: s,
    })).toEqual([]);
  });
});

describe('KCP/Smart QC audit fixes: sampling, SLA, blocking', () => {
  const fields = [
    { key: 'paint', type: 'check', required: true, photo: 'required' as const,
      qc: { kind: 'smart_qc' as const, severity: 'minor' as const, on_fail: 'snag' as const, blocking: false, comment_required_on_fail: false, snag_type_code: 'PAINT_CW', snag_scope: 'CW' as const } },
  ];

  it('an answered failure is never sampled away, even at a 0% sample rate', () => {
    const settings = { ...qcFormSettings(undefined), sample_rate_pct: 0 };
    const { errors, evaluation } = evaluateQc(fields, { paint: false }, ['paint'], settings, 'seed-1');
    expect(errors).toEqual([]);
    expect(evaluation?.points[0]).toMatchObject({ result: 'fail', status: 'pending', sampled: true, followup: 'snag' });
    expect(evaluation?.followups).toEqual([{ key: 'paint', action: 'snag' }]);
    // Sampling still leaves out an unanswered optional point.
    const optional = [{ ...fields[0]!, required: false, qc: { ...fields[0]!.qc, optional: true } }];
    expect(evaluateQc(optional, {}, [], settings, 'seed-1').evaluation?.points[0]?.result).toBe('skipped');
  });

  it('the sample bucket is the one hash shared with the database door', async () => {
    const { qcSampleBucket } = await import('../src/field-forms/kcp-smart-qc.rules');
    // h = h*31 + char over '<seed>:<key>', bucket = h mod 100 (SQL computes
    // the same polynomial in migration 1510; no hashtext).
    expect(qcSampleBucket('seed-1', 'paint')).toBe(69);
    expect(qcSampled('seed-1', 'paint', 70, 'minor', false)).toBe(true);
    expect(qcSampled('seed-1', 'paint', 69, 'minor', false)).toBe(false);
  });

  it('report delay is per point against its pinned SLA, and skipped blocking points do not block', () => {
    const points = [
      { key: 'a', kind: 'kcp' as const, severity: 'major' as const, blocking: true, result: 'pass' as const, status: 'pending' as const, submitted_at: '2026-12-10T00:00:00Z', sla_days: 7 },
      { key: 'b', kind: 'kcp' as const, severity: 'major' as const, blocking: true, result: 'pass' as const, status: 'pending' as const, submitted_at: '2026-12-10T00:00:00Z', sla_days: 2 },
      { key: 'c', kind: 'smart_qc' as const, severity: 'minor' as const, blocking: true, result: 'skipped' as const, status: 'skipped' as const, submitted_at: '2026-12-01T00:00:00Z', sla_days: 1 },
    ];
    const r = qcReport(points, '2026-12-15', 3);
    expect(r.overdue_pending).toBe(1);
    expect(r.blocking_open).toBe(2);
  });
});

describe('KCP/Smart QC settings trap (audit fix)', () => {
  it('removing the last point keeps the quality settings switched off, so the form still saves', async () => {
    const { withoutOrphanQuality } = await import('../src/field-forms/field-forms.service');
    const orphan = [{ code: 'x', fields: [{ key: 'note' }], quality: { ...qcFormSettings(undefined), ai_draft_enabled: true } }];
    expect(withoutOrphanQuality(orphan)[0]!.quality).toMatchObject({ enabled: false, ai_draft_enabled: true });
    expect(qcTemplateErrors([], qcFormSettings(withoutOrphanQuality(orphan)[0]!.quality))).toEqual([]);
    const withPoint = [{ code: 'y', fields: FORM.fields, quality: qcFormSettings(undefined) }];
    expect(withoutOrphanQuality(withPoint)[0]!.quality.enabled).toBe(true);
    const bare = [{ code: 'z', fields: [{ key: 'note' }] }];
    expect(withoutOrphanQuality(bare)[0]).toEqual(bare[0]);
  });
});
