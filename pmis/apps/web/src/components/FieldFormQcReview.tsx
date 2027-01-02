import { Camera, Check, RotateCcw, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDecideFieldFormQc, useFieldFormPhoto, useFieldFormQc, useFieldFormQcAiDraft,
  useSiteFieldFormQcReport,
} from '@/api/fieldForms';
import type { FieldFormKind, FieldFormQcPoint } from '@/api/types';
import { errText } from '@/components/FormDialog';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Live site aggregate of the control points (GET .../qc-report). */
export function FieldFormQcReportSummary({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const q = useSiteFieldFormQcReport(siteId);
  if (q.isPending) return <p className="text-sm text-mute" data-testid="field-qc-report-loading">{t('field.qc_report_loading')}</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-sm text-danger" data-testid="field-qc-report-error">{t('field.qc_report_error')}</p>;
  const r = q.data;
  if (!r.total) return null;
  return (
    <div className="rounded border border-line p-2 text-sm" data-testid="field-qc-report">
      <p className="font-semibold">{t('field.qc_report_title')}</p>
      <p className="text-mute" data-testid="field-qc-report-counts">
        {t('field.qc_report_counts', {
          total: r.total, pass: r.pass, fail: r.fail, pending: r.pending,
          approved: r.approved, rejected: r.rejected, rework: r.rework, skipped: r.skipped,
        })}
      </p>
      <p className="text-mute">
        {t('field.qc_report_more', {
          rate: r.pass_rate === null ? '—' : `${r.pass_rate}%`,
          critical: r.critical_failed, blocking: r.blocking_open, overdue: r.overdue_pending,
          snags: r.snags_created, ncrs: r.ncrs_created,
        })}
      </p>
    </div>
  );
}

function QcPhoto({ submissionId, point, label }: { submissionId: string; point: FieldFormQcPoint; label: string }) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  const q = useFieldFormPhoto(submissionId, point.key, show);
  if (point.result === 'skipped') return <span className="text-xs text-mute">{t('field.qc_photo_skipped')}</span>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-sm gap-1" data-testid={`field-qc-photo-${point.key}`}
        aria-expanded={show} onClick={() => setShow((v) => !v)}>
        <Camera size={14} aria-hidden />{show ? t('field.qc_photo_hide') : t('field.qc_photo_show')}
      </button>
      {show && q.isPending && <span className="text-xs text-mute">{t('field.qc_photo_loading')}</span>}
      {show && q.isError && <span role="alert" className="text-xs text-danger">{t('field.qc_photo_error')}</span>}
      {show && q.data && (
        <img src={q.data} width={1600} height={1200} alt={t('field.check_photo_alt', { item: label })}
          className="max-h-64 w-auto rounded border border-line object-contain" data-testid={`field-qc-photo-img-${point.key}`} />
      )}
    </span>
  );
}

function QcDecision({ submissionId, siteId, point }: { submissionId: string; siteId: string; point: FieldFormQcPoint }) {
  const { t } = useTranslation();
  const decide = useDecideFieldFormQc(submissionId, siteId);
  const [note, setNote] = useState('');
  const [snagId, setSnagId] = useState('');
  const [ncrId, setNcrId] = useState('');
  if (point.status !== 'pending') return null;
  const linksBad = (!!snagId.trim() && !UUID.test(snagId.trim())) || (!!ncrId.trim() && !UUID.test(ncrId.trim()));
  const act = (decision: 'approve' | 'reject' | 'rework') => decide.mutate({
    field_key: point.key, decision,
    note: note.trim() || null,
    snag_id: snagId.trim() || null, ncr_record_id: ncrId.trim() || null,
  });
  return (
    <div className="space-y-2" data-testid={`field-qc-decision-${point.key}`}>
      <input className="input w-full" maxLength={1000} data-testid={`field-qc-note-${point.key}`}
        aria-label={t('field.qc_decision_note')} placeholder={t('field.qc_decision_note')}
        value={note} onChange={(e) => setNote(e.target.value)} />
      {(!point.snag_id || !point.ncr_record_id) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {!point.snag_id && (
            <input className="input w-full" dir="ltr" maxLength={36} data-testid={`field-qc-snag-${point.key}`}
              aria-label={t('field.qc_link_snag_id')} placeholder={t('field.qc_link_snag_id')} aria-invalid={linksBad || undefined} aria-describedby={linksBad ? `field-qc-links-error-${point.key}` : undefined}
              value={snagId} onChange={(e) => setSnagId(e.target.value)} />
          )}
          {!point.ncr_record_id && (
            <input className="input w-full" dir="ltr" maxLength={36} data-testid={`field-qc-ncr-${point.key}`}
              aria-label={t('field.qc_link_ncr_id')} placeholder={t('field.qc_link_ncr_id')} aria-invalid={linksBad || undefined} aria-describedby={linksBad ? `field-qc-links-error-${point.key}` : undefined}
              value={ncrId} onChange={(e) => setNcrId(e.target.value)} />
          )}
        </div>
      )}
      {linksBad && <p role="alert" id={`field-qc-links-error-${point.key}`} className="text-xs text-danger">{t('field.qc_link_required')}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-sm btn-accent gap-1" data-testid={`field-qc-approve-${point.key}`}
          disabled={decide.isPending || linksBad || point.result === 'fail'}
          title={point.result === 'fail' ? t('field.qc_failed_not_approvable') : undefined}
          onClick={() => act('approve')}><Check size={14} aria-hidden />{t('field.qc_approve')}</button>
        <button type="button" className="btn btn-sm btn-danger gap-1" data-testid={`field-qc-reject-${point.key}`}
          disabled={decide.isPending || linksBad || !note.trim()}
          onClick={() => act('reject')}><X size={14} aria-hidden />{t('field.qc_reject')}</button>
        <button type="button" className="btn btn-sm gap-1" data-testid={`field-qc-rework-${point.key}`}
          disabled={decide.isPending || linksBad || !note.trim()}
          onClick={() => act('rework')}><RotateCcw size={14} aria-hidden />{t('field.qc_rework')}</button>
      </div>
      {!note.trim() && <p className="text-xs text-mute">{t('field.qc_note_required')}</p>}
      {point.result === 'fail' && <p className="text-xs text-mute">{t('field.qc_failed_not_approvable')}</p>}
      {decide.isError && <p role="alert" className="text-xs text-danger" data-testid={`field-qc-decision-error-${point.key}`}>{errText(decide.error, t)}</p>}
    </div>
  );
}

/**
 * ISDP-05 review of one sent form: every KCP/Smart QC point with its result,
 * photo evidence, Snag/NCR links and the per-point approve / reject / rework
 * decision (the server enforces the Quality approve right and that the
 * approver is not the executor), plus the AI draft where the form enables it.
 */
export function FieldFormQcReview({ submissionId, siteId, kind }: {
  submissionId: string; siteId: string; kind?: FieldFormKind;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const q = useFieldFormQc(submissionId);
  const draft = useFieldFormQcAiDraft(submissionId);
  if (q.isPending) return <p className="text-sm text-mute" data-testid="field-qc-loading">{t('field.qc_loading')}</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-sm text-danger" data-testid="field-qc-error">{t('field.qc_error')}</p>;
  const state = q.data;
  const aiEnabled = state.quality?.ai_draft_enabled === true || kind?.quality?.ai_draft_enabled === true;
  const labelOf = (p: FieldFormQcPoint): string => {
    const snap = p.point_snapshot ?? {};
    const field = kind?.fields.find((f) => f.key === p.key);
    const en = String(snap.label_en ?? field?.label_en ?? p.key);
    const arLabel = String(snap.label_ar ?? field?.label_ar ?? '');
    return ar && arLabel ? arLabel : en;
  };
  return (
    <div className="space-y-2 rounded border border-line p-3" data-testid={`field-qc-review-${submissionId}`}>
      <p className="text-sm font-semibold" data-testid="field-qc-overall">
        {t('field.qc_overall', { state: t(`field.qc_status_${state.overall?.state ?? 'pending'}`) })}
        {state.overall?.acceptance_blocked ? ` · ${t('field.qc_acceptance_blocked')}` : ''}
      </p>
      {state.points.length === 0 && <p className="text-sm text-mute">{t('field.qc_none')}</p>}
      {state.points.map((p) => (
        <div key={p.key} className="space-y-2 border-t border-line pt-2" data-testid={`field-qc-point-${p.key}`}>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{labelOf(p)}</span>
            <span className="chip">{p.kind === 'kcp' ? 'KCP' : 'Smart QC'}</span>
            <span className="chip">{t(`field.qc_severity_${p.severity}`)}</span>
            {p.blocking && <span className="chip">{t('field.qc_blocking')}</span>}
            <span className="chip" data-testid={`field-qc-result-${p.key}`}>{t(`field.qc_result_${p.result}`)}</span>
            <span className="chip" data-testid={`field-qc-status-${p.key}`}>{t(`field.qc_status_${p.status}`)}</span>
          </p>
          {(p.measurement != null || p.comment) && (
            <p className="text-sm text-mute">
              {p.measurement != null && `${t('field.qc_measurement')}: ${p.measurement}${p.measurement_unit ? ` ${p.measurement_unit}` : ''}`}
              {p.measurement != null && p.comment ? ' · ' : ''}
              {p.comment ?? ''}
            </p>
          )}
          {(p.snag_id || p.ncr_record_id || p.task_id || p.work_order_ref || p.acceptance_record_id || p.rework_of_submission_id) && (
            <p className="break-all text-xs text-mute" data-testid={`field-qc-links-${p.key}`}>
              {[
                p.snag_id && `${t('field.qc_snag')}: ${p.snag_id}`,
                p.ncr_record_id && `${t('field.qc_ncr')}: ${p.ncr_record_id}`,
                p.task_id && `${t('field.qc_link_task_id')}: ${p.task_id}`,
                p.work_order_ref && `${t('field.qc_link_work_order_ref')}: ${p.work_order_ref}`,
                p.acceptance_record_id && `${t('field.qc_link_acceptance_record_id')}: ${p.acceptance_record_id}`,
                p.rework_of_submission_id && `${t('field.qc_link_rework_of_submission_id')}: ${p.rework_of_submission_id}`,
              ].filter(Boolean).join(' · ')}
            </p>
          )}
          {p.decision_note && <p className="text-sm text-mute">{t('field.qc_decision_note')}: {p.decision_note}</p>}
          <QcPhoto submissionId={submissionId} point={p} label={labelOf(p)} />
          <QcDecision submissionId={submissionId} siteId={siteId} point={p} />
        </div>
      ))}
      {aiEnabled && (
        <div className="space-y-2 border-t border-line pt-2">
          <button type="button" className="btn btn-sm gap-1" data-testid="field-qc-ai-draft"
            disabled={draft.isPending} onClick={() => draft.mutate()}>
            <Sparkles size={14} aria-hidden />{t('field.qc_ai_draft')}
          </button>
          <p className="text-xs text-mute">{t('field.qc_ai_draft_note')}</p>
          {draft.isError && <p role="alert" className="text-xs text-danger">{errText(draft.error, t)}</p>}
          {draft.data && <pre className="whitespace-pre-wrap text-sm" data-testid="field-qc-ai-draft-text">{draft.data.text}</pre>}
        </div>
      )}
    </div>
  );
}
