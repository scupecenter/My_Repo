import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  usePmoAssignment, usePmoAssignmentChoose, usePmoAssignmentClose,
  usePmoAssignmentDraft, usePmoAssignmentIssue, usePmoAssignmentLink,
} from '@/api/fleet';
import { ApiError } from '@/api/client';
import { useToast } from './Toast';

/**
 * The PMO assignment inside the system (12431): PMO chooses the executor from its agreed
 * positions (settings), the chosen executor drafts here, PMO issues/uploads the assignment
 * in the system and closes the request. The letter is printed from the issued system record
 * as a copy only - there is no parallel paper path.
 */
export function PmoAssignmentPanel({ recordId, onPrint }: { recordId: string; onPrint?: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoAssignment(recordId);
  const choose = usePmoAssignmentChoose(recordId);
  const draft = usePmoAssignmentDraft(recordId);
  const issue = usePmoAssignmentIssue(recordId);
  const close = usePmoAssignmentClose(recordId);
  const link = usePmoAssignmentLink();
  const [executor, setExecutor] = useState('');
  const [text, setText] = useState('');
  const a = q.data;
  if (!a) return null;
  const busy = choose.isPending || draft.isPending || issue.isPending || close.isPending || link.isPending;
  const fail = (e: ApiError) => toast(e.message, 'err');
  const done = (key: string) => () => toast(t(key), 'ok');
  const picked = a.eligible_executors.find((x) => `${x.user_id}:${x.position_code}` === executor);

  return (
    <section className="card p-3" data-testid="pmo-assignment" data-state={a.state}>
      <h3 className="text-sm font-bold">{t('pmoAssignment.title')}</h3>
      {a.work_type && (
        <p className="text-xs" data-testid="pmo-assignment-work-type">
          {t('pmoAssignment.work_type', { type: a.work_type.en, reason: a.reason ?? '' })}
          {a.origin_task_code ? ` · ${a.origin_task_code}` : ''}
        </p>
      )}
      {a.unified_request && (
        <p className="text-xs" data-testid="pmo-assignment-unified-request">
          {t('pmoAssignment.unified_request', { state: a.unified_request.state })}
          {a.unified_request.register_record_id !== recordId && (
            <button type="button" className="btn btn-ghost" data-testid="pmo-assignment-link"
              disabled={busy}
              onClick={() => link.mutate(a.unified_request!.id,
                { onSuccess: done('pmoAssignment.linked_unified_request'), onError: fail })}>
              {t('pmoAssignment.link_unified_request')}
            </button>
          )}
        </p>
      )}
      <p className="text-xs text-mute" data-testid="pmo-assignment-state">
        {t(`pmoAssignment.state_${a.state}`)}
        {a.executor_position ? ` · ${a.executor_position}` : ''}
        {a.issued_at ? ` · ${t('pmoAssignment.issued_at', { at: a.issued_at })}` : ''}
        {a.closed_at ? ` · ${t('pmoAssignment.closed_at', { at: a.closed_at })}` : ''}
      </p>
      {(a.state === 'requested' || a.state === 'drafting') && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select className="input w-auto" data-testid="pmo-assignment-executor" aria-label={t('pmoAssignment.executor')}
            value={executor} onChange={(e) => setExecutor(e.target.value)}>
            <option value="">{t('pmoAssignment.executor_pick')}</option>
            {a.eligible_executors.map((x) => (
              <option key={`${x.user_id}:${x.position_code}`} value={`${x.user_id}:${x.position_code}`}>
                {x.display_name} — {x.position_code}
              </option>
            ))}
          </select>
          <button type="button" className="btn" data-testid="pmo-assignment-choose" disabled={busy || !picked}
            onClick={() => picked && choose.mutate(
              { executor_user_id: picked.user_id, position_code: picked.position_code },
              { onSuccess: done('pmoAssignment.chosen'), onError: fail })}>
            {t('pmoAssignment.choose')}
          </button>
        </div>
      )}
      {(a.state === 'drafting' || a.state === 'ready') && (
        <div className="mt-2 space-y-2">
          <textarea className="input w-full" rows={4} data-testid="pmo-assignment-draft"
            aria-label={t('pmoAssignment.draft')} placeholder={t('pmoAssignment.draft')}
            value={text || a.draft_text || a.draft_template || ''} onChange={(e) => setText(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn" data-testid="pmo-assignment-save-draft"
              disabled={busy || !(text || a.draft_text || a.draft_template)}
              onClick={() => draft.mutate({ draft_text: text || a.draft_text || a.draft_template || '' },
                { onSuccess: done('pmoAssignment.draft_saved'), onError: fail })}>
              {t('pmoAssignment.save_draft')}
            </button>
            {a.state === 'ready' && (
              <button type="button" className="btn" data-testid="pmo-assignment-issue" disabled={busy}
                onClick={() => issue.mutate(undefined, { onSuccess: done('pmoAssignment.issued'), onError: fail })}>
                {t('pmoAssignment.issue')}
              </button>
            )}
          </div>
        </div>
      )}
      {(a.state === 'issued' || a.state === 'uploaded') && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-xs text-mute">{t('pmoAssignment.print_only')}</p>
          <p className="text-xs text-mute" data-testid="pmo-assignment-auto-close">{t('pmoAssignment.auto_close')}</p>
          {onPrint && (
            <button type="button" className="btn btn-ghost" data-testid="pmo-assignment-print" onClick={onPrint}>
              {t('trip.print_letter')}
            </button>
          )}
        </div>
      )}
      {a.stamp && (
        <p className="mt-2 text-xs font-semibold" data-testid="pmo-assignment-stamp">
          {t('pmoAssignment.stamp', { text: a.stamp.text_en, position: a.stamp.issuer_position, at: a.stamp.issued_at })}
          {' · '}<span className="mono">{a.stamp.fingerprint.slice(0, 12)}</span>
        </p>
      )}
      <p className="mt-2 text-xs" data-testid="pmo-assignment-plan">
        {t('pmoAssignment.plan_three', {
          vehicle: t(a.plan.vehicle.complete ? 'pmoAssignment.done' : 'pmoAssignment.waiting'),
          advance: t(a.plan.advance.complete ? 'pmoAssignment.done' : 'pmoAssignment.waiting'),
          assignment: t(a.plan.assignment.complete ? 'pmoAssignment.done' : 'pmoAssignment.waiting'),
        })}
        {a.plan.all_complete ? ` · ${t('pmoAssignment.plan_complete')}` : ''}
        {a.returned_to_plan_at ? ` · ${t('pmoAssignment.returned_to_plan', { at: a.returned_to_plan_at })}` : ''}
      </p>
      {a.draft_text && a.state !== 'drafting' && a.state !== 'ready' && (
        <p className="mt-2 whitespace-pre-wrap text-sm" data-testid="pmo-assignment-text">{a.draft_text}</p>
      )}
    </section>
  );
}
