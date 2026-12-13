import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { DraftRegion } from '@/components/DraftRegion';
import { exportInboxLog, useDecideIntake, useInboxLog, useIntakeQueue, useStageIntake, type IntakeRow } from '@/api/masterImport';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { registerErrorMessage } from '@/lib/registerErrors';

const KINDS = ['site', 'contractor', 'user'] as const;
const STATUSES = ['pending', 'accepted', 'rejected', 'conflict'] as const;
const errorLines = (e: unknown): string[] => (e instanceof ApiError && Array.isArray(e.problem.errors) ? e.problem.errors.map((x) => `${x.path}: ${x.message}`) : []);

/**
 * DI-3: the review queue of the data intake (Settings > Template mapping). Names a file wrote for a site, a contractor or a person wait here with the candidates
 * of the match engine. A match is pre-selected; nothing is accepted by itself. Accepting writes an alias and the decision, nothing else. A reason is required.
 */
export function IntakeReview() {
  const { t } = useTranslation();
  const toast = useToast();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('pending');
  const [queueBatch, setQueueBatch] = useState<string | undefined>(undefined);
  const q = useIntakeQueue(status, queueBatch);
  const stage = useStageIntake();
  const decide = useDecideIntake();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('site');
  const [names, setNames] = useState('');
  const [fileName, setFileName] = useState('');
  const [reason, setReason] = useState('');
  // C5-6: the inbox log filters (one row per staged file).
  const [logSender, setLogSender] = useState('');
  const [logKind, setLogKind] = useState('');
  const [logStatus, setLogStatus] = useState('');
  const [logFrom, setLogFrom] = useState('');
  const [logTo, setLogTo] = useState('');
  const logQ = useInboxLog({ sender: logSender || undefined, kind: logKind || undefined, status: logStatus || undefined, from: logFrom || undefined, to: logTo || undefined });
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [errs, setErrs] = useState<string[]>([]);
  const onError = (e: unknown) => setErrs(errorLines(e).length ? errorLines(e) : [registerErrorMessage(t, e)]);
  if (q.isLoading) return <LoadingSkeleton />;
  if (q.error instanceof ApiError && q.error.status === 403) return <EmptyState title={t('tmap.review_forbidden')} />;
  if (!q.data) return <ErrorState onRetry={() => void q.refetch()} />;
  const items = q.data.items;
  const pending = status === 'pending';
  const pre = items.filter((r) => r.preselected);
  const chosen = items.filter((r) => sel[r.id]);
  const run = (body: Parameters<typeof decide.mutate>[0]) => decide.mutate(body, {
    onSuccess: (r) => { toast(t('tmap.review_done', { accepted: r.accepted, rejected: r.rejected, conflicts: r.conflicts, failed: r.failed.length })); setErrs([]); setSel({}); setReason(''); },
    onError,
  });
  const send = () => {
    const values = names.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!values.length) return;
    stage.mutate({ kind, values, ...(fileName.trim() ? { file_name: fileName.trim() } : {}) }, {
      onSuccess: (r) => { toast(t('tmap.review_staged', { staged: r.staged, known: r.already_known, waiting: r.already_waiting })); setNames(''); setFileName(''); setErrs([]); },
      onError,
    });
  };
  return (
    <section className="space-y-3" data-testid="intake-review">
      <DraftRegion id="intake-review" scope="pages">
      <p className="text-sm text-mute">{t('tmap.review_hint')}</p>
      <form className="card grid gap-2 p-3 sm:grid-cols-[10rem_1fr_auto]" data-testid="intake-stage-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className="text-sm">{t('tmap.review_kind')}
          <select className="input mt-1 w-full" data-testid="intake-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
          </select>
        </label>
        <label className="text-sm">{t('tmap.review_names')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="intake-names" value={names} onChange={(e) => setNames(e.target.value)} />
        </label>
        <button className="btn btn-primary self-end px-3 py-1 text-sm" data-testid="intake-stage" disabled={stage.isPending || !names.trim()}>{t('tmap.review_stage')}</button>
        <label className="text-sm sm:col-span-3">{t('tmap.review_file')}
          <input className="input mt-1 w-full" data-testid="intake-file-name" value={fileName} onChange={(e) => setFileName(e.target.value)} />
        </label>
      </form>
      <div role="tablist" className="flex flex-wrap items-center gap-1">
        {STATUSES.map((s) => (
          <button key={s} role="tab" aria-selected={status === s} data-testid={`intake-status-${s}`} className={`btn px-2 py-1 text-xs ${status === s ? 'btn-primary' : ''}`}
            onClick={() => { setStatus(s); setSel({}); }}>{t(`tmap.review_status_${s}`)} ({q.data.counts[s] ?? 0})</button>
        ))}
      </div>
      {pending && items.length > 0 && (
        <div className="card flex flex-wrap items-end gap-2 p-3" data-testid="intake-actions">
          <label className="min-w-[14rem] flex-1 text-sm">{t('mi.reason')}
            <input className="input mt-1 w-full" data-testid="intake-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button className="btn btn-primary px-3 py-1 text-sm" data-testid="intake-accept-pre" disabled={decide.isPending || !pre.length || reason.trim().length < 3}
            onClick={() => run({ action: 'accept', reason })}>{t('tmap.review_accept_pre', { n: pre.length })}</button>
          <button className="btn px-3 py-1 text-sm" data-testid="intake-accept-sel" disabled={decide.isPending || !chosen.length || reason.trim().length < 3}
            onClick={() => run({ action: 'accept', ids: chosen.map((r) => r.id), reason })}>{t('tmap.review_accept_sel', { n: chosen.length })}</button>
          <button className="btn px-3 py-1 text-sm" data-testid="intake-reject-sel" disabled={decide.isPending || !chosen.length || reason.trim().length < 3}
            onClick={() => run({ action: 'reject', ids: chosen.map((r) => r.id), reason })}>{t('tmap.review_reject_sel', { n: chosen.length })}</button>
        </div>
      )}
      {queueBatch && (
        <div className="card flex flex-wrap items-center gap-2 p-3" data-testid="intake-batch-filter">
          <span className="text-sm">{t('tmap.inbox_log_batch')}: <strong>{queueBatch}</strong></span>
          <button className="btn px-2 py-1 text-xs" data-testid="intake-batch-clear" onClick={() => setQueueBatch(undefined)}>{t('tmap.inbox_log_clear')}</button>
        </div>
      )}
      {errs.length > 0 && <ul className="text-sm text-lateInk" role="alert">{errs.map((e) => <li key={e}>{e}</li>)}</ul>}
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm" data-testid="intake-table">
          <thead className="bg-card2 text-mute"><tr>{['', 'value', 'kind', 'best', 'score', 'why', 'decision'].map((c) => <th key={c} className="p-2 text-start">{c ? t(`tmap.review_col_${c}`) : ''}</th>)}</tr></thead>
          <tbody>
            {items.map((r: IntakeRow) => {
              const top = r.candidates[0];
              return (
                <tr key={r.id} className="border-t border-line" data-testid={`intake-row-${r.id}`} data-preselected={r.preselected ? 'true' : 'false'}>
                  <td className="p-2">{pending && <input type="checkbox" aria-label={r.value} data-testid={`intake-pick-${r.id}`} checked={!!sel[r.id]} onChange={(e) => setSel({ ...sel, [r.id]: e.target.checked })} />}</td>
                  <td className="p-2 font-semibold">{r.value}</td>
                  <td className="p-2">{t(`tmap.tab_${r.kind}`)}</td>
                  <td className="p-2">{top ? `${top.label} (${top.code})` : '—'}</td>
                  <td className="p-2">{r.top_score ?? '—'}</td>
                  <td className="p-2 text-mute">{top ? t(`tmap.review_why_${top.reason}`) : ''}</td>
                  <td className="p-2"><span className={`chip ${r.preselected ? 'bg-doneBg text-doneInk' : 'bg-lateBg text-lateInk'}`}>{t(`tmap.review_decision_${r.decision}`)}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!items.length && <EmptyState title={t('tmap.review_empty')} />}
      </div>
      <div className="card space-y-2 p-3" data-testid="inbox-log">
        <h3 className="text-sm font-semibold">{t('tmap.inbox_log_title')}</h3>
        <p className="text-sm text-mute">{t('tmap.inbox_log_hint')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{t('tmap.inbox_log_sender')}
            <input className="input mt-1 w-full" data-testid="inbox-log-sender" value={logSender} onChange={(e) => setLogSender(e.target.value)} />
          </label>
          <label className="text-sm">{t('tmap.review_col_kind')}
            <select className="input mt-1 w-full" data-testid="inbox-log-kind" value={logKind} onChange={(e) => setLogKind(e.target.value)}>
              <option value="">—</option>
              {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('tmap.inbox_log_status')}
            <select className="input mt-1 w-full" data-testid="inbox-log-status" value={logStatus} onChange={(e) => setLogStatus(e.target.value)}>
              <option value="">—</option>
              {(['stored', 'partial', 'rejected'] as const).map((s) => <option key={s} value={s}>{t(`tmap.inbox_log_status_${s}`)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('tmap.inbox_log_from')}
            <input type="date" className="input mt-1 w-full" data-testid="inbox-log-from" value={logFrom} onChange={(e) => setLogFrom(e.target.value)} />
          </label>
          <label className="text-sm">{t('tmap.inbox_log_to')}
            <input type="date" className="input mt-1 w-full" data-testid="inbox-log-to" value={logTo} onChange={(e) => setLogTo(e.target.value)} />
          </label>
          <button className="btn px-3 py-1 text-sm" data-testid="inbox-log-export" onClick={() => exportInboxLog({ sender: logSender || undefined, kind: logKind || undefined, status: logStatus || undefined, from: logFrom || undefined, to: logTo || undefined })}>{t('tmap.inbox_log_export')}</button>
        </div>
        {logQ.isLoading ? <LoadingSkeleton /> : logQ.error instanceof ApiError && logQ.error.status === 403 ? <EmptyState title={t('tmap.review_forbidden')} /> : !logQ.data ? <ErrorState onRetry={() => void logQ.refetch()} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm" data-testid="inbox-log-table">
              <thead className="bg-card2 text-mute"><tr>
                <th className="p-2 text-start">{t('tmap.inbox_log_file')}</th>
                <th className="p-2 text-start">{t('tmap.inbox_log_sender')}</th>
                <th className="p-2 text-start">{t('tmap.inbox_log_when')}</th>
                <th className="p-2 text-start">{t('tmap.review_col_kind')}</th>
                <th className="p-2 text-start">{t('tmap.inbox_log_stored')}</th>
                <th className="p-2 text-start">{t('tmap.inbox_log_matched')}</th>
                <th className="p-2 text-start">{t('tmap.inbox_log_status')}</th>
                <th className="p-2 text-start">{t('tmap.inbox_log_batch')}</th>
              </tr></thead>
              <tbody>
                {logQ.data.items.map((r) => (
                  <tr key={r.id} className="border-t border-line" data-testid={`inbox-log-row-${r.id}`}>
                    <td className="p-2 font-semibold">{r.file_name ?? '—'}</td>
                    <td className="p-2">{r.sender_name ?? r.sender_email ?? '—'}</td>
                    <td className="p-2">{new Date(r.created_at).toLocaleString()}</td>
                    <td className="p-2">{t(`tmap.tab_${r.kind}`)}</td>
                    <td className="p-2">{r.staged}</td>
                    <td className="p-2">{r.matched}</td>
                    <td className="p-2">{t(`tmap.inbox_log_status_${r.status}`)}</td>
                    <td className="p-2"><button className="btn px-2 py-1 text-xs" data-testid={`inbox-log-queue-${r.id}`} onClick={() => { setQueueBatch(r.batch); setStatus('pending'); }}>{r.batch}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!logQ.data.items.length && <EmptyState title={t('tmap.inbox_log_empty')} />}
          </div>
        )}
      </div>
      </DraftRegion>
    </section>
  );
}
