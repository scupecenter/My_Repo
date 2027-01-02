import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { DraftRegion } from '@/components/DraftRegion';
import { useDecideIntake, useIntakeQueue, useStageIntake, type IntakeRow } from '@/api/masterImport';
import { useEmailInboxLog, useEmailInboxPreview, useSetEmailInboxPreviewSheet, useStageEmailInboxPreview } from '@/api/emailIntake';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { registerErrorMessage } from '@/lib/registerErrors';
import { Select } from '@/components/ui/Select';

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
  // DI-8 (10210): the Data quality report links here per kind (?kind=&status=). The params only set the initial
  // state; the pickers stay free afterwards. Unknown values fall back to the defaults (an unknown kind is never
  // sent to the queue: the stakeholder and risk kinds only exist once those registers land).
  const [sp] = useSearchParams();
  const urlKind = (KINDS as readonly string[]).includes(sp.get('kind') ?? '') ? (sp.get('kind') as (typeof KINDS)[number]) : undefined;
  const [status, setStatus] = useState<(typeof STATUSES)[number]>(() => {
    const s = sp.get('status');
    return (STATUSES as readonly string[]).includes(s ?? '') ? (s as (typeof STATUSES)[number]) : 'pending';
  });
  const q = useIntakeQueue(status, urlKind);
  const stage = useStageIntake();
  const decide = useDecideIntake();
  const [kind, setKind] = useState<(typeof KINDS)[number]>(urlKind ?? 'site');
  const [names, setNames] = useState('');
  const [reason, setReason] = useState('');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [errs, setErrs] = useState<string[]>([]);
  const [logResult, setLogResult] = useState('');
  const [previewId, setPreviewId] = useState('');
  const [previewKind, setPreviewKind] = useState<'site' | 'contractor' | 'user'>('site');
  const log = useEmailInboxLog(logResult, '', true);
  const preview = useEmailInboxPreview(previewId, previewId !== '');
  const pickSheet = useSetEmailInboxPreviewSheet(previewId);
  const stagePreview = useStageEmailInboxPreview(previewId);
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
    stage.mutate({ kind, values }, {
      onSuccess: (r) => { toast(t('tmap.review_staged', { staged: r.staged, known: r.already_known, waiting: r.already_waiting })); setNames(''); setErrs([]); },
      onError,
    });
  };
  return (
    <section className="space-y-3" data-testid="intake-review">
      <DraftRegion id="intake-review" scope="pages">
      <p className="text-sm text-mute">{t('tmap.review_hint')}</p>
      <form className="card grid gap-2 p-3 sm:grid-cols-[10rem_1fr_auto]" data-testid="intake-stage-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className="text-sm">{t('tmap.review_kind')}
          <Select className="input mt-1 w-full" data-testid="intake-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
          </Select>
        </label>
        <label className="text-sm">{t('tmap.review_names')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="intake-names" value={names} onChange={(e) => setNames(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-primary self-end px-3 py-1 text-sm" data-testid="intake-stage" disabled={stage.isPending || !names.trim()}>{t('tmap.review_stage')}</button>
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
      {errs.length > 0 && <ul className="text-sm text-lateInk" role="alert" id="intake-errors">{errs.map((e) => <li key={e}>{e}</li>)}</ul>}
      {errs.length > 0 && <ul className="text-sm text-lateInk" role="alert">{errs.map((e) => <li key={e}>{e}</li>)}</ul>}
      <EmailInboxSection
        log={log.data} logResult={logResult} setLogResult={setLogResult}
        previewId={previewId} setPreviewId={setPreviewId} preview={preview.data}
        previewKind={previewKind} setPreviewKind={setPreviewKind}
        onSheet={(sheet) => pickSheet.mutate({ sheet }, { onError })}
        onStage={() => stagePreview.mutate({ kind: previewKind }, {
          onSuccess: (r) => { toast(t('tmap.review_staged', { staged: r.staged, known: r.already_known, waiting: r.already_waiting })); setErrs([]); },
          onError,
        })}
      />
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm" data-testid="intake-table">
          <caption className="sr-only">{t('tmap.title')}</caption>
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
      </DraftRegion>
    </section>
  );
}

/**
 * C5-7: the email inbox log and the paste preview, inside the review queue. The log shows every mail the gateway
 * delivered (sender, file, result); a row opens its preview — the names of one sheet that matched no rule. Choosing
 * another sheet re-reads nothing; staging sends the names to the same queue above, where a reviewer decides.
 */
function EmailInboxSection({ log, logResult, setLogResult, previewId, setPreviewId, preview, previewKind, setPreviewKind, onSheet, onStage }: {
  log: { counts: Record<string, number>; items: import('@/api/emailIntake').EmailInboxLogItem[] } | undefined;
  logResult: string; setLogResult: (v: string) => void;
  previewId: string; setPreviewId: (v: string) => void;
  preview: import('@/api/emailIntake').EmailInboxPreview | undefined;
  previewKind: 'site' | 'contractor' | 'user'; setPreviewKind: (v: 'site' | 'contractor' | 'user') => void;
  onSheet: (sheet: string) => void; onStage: () => void;
}) {
  const { t } = useTranslation();
  const names = preview?.extracted_names.find((x) => x.sheet === (preview?.selected_sheet ?? preview?.sheets[0]))?.names ?? [];
  return (
    <section className="card space-y-3 p-3" data-testid="email-inbox-section">
      <div className="flex flex-wrap items-end gap-3">
        <div className="me-auto"><h2 className="font-bold">{t('emailInbox.log_title')}</h2><p className="text-sm text-mute">{t('emailInbox.log_note')}</p></div>
        <label className="text-xs font-semibold text-mute">{t('emailInbox.log_col_result')}
          <select className="input mt-1 block" data-testid="email-inbox-filter" value={logResult} onChange={(e) => setLogResult(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {(['staged', 'preview', 'quarantined', 'rejected'] as const).map((r) => <option key={r} value={r}>{t(`emailInbox.result_${r}`)}</option>)}
          </select></label>
      </div>
      {!log ? <p className="text-sm text-mute">{t('emailInbox.log_empty')}</p>
        : log.items.length === 0 ? <p className="text-sm text-mute">{t('emailInbox.log_empty')}</p>
        : (
          <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm" data-testid="email-inbox-table">
            <thead className="bg-card2 text-mute"><tr>
              <th className="p-2 text-start">{t('emailInbox.log_col_sender')}</th>
              <th className="p-2 text-start">{t('emailInbox.log_col_filename')}</th>
              <th className="p-2 text-start">{t('emailInbox.log_col_result')}</th>
              <th className="p-2 text-start">{t('emailInbox.log_col_staged')}</th>
              <th className="p-2 text-start">{t('emailInbox.log_col_received')}</th>
              <th className="p-2 text-start">{t('emailInbox.log_col_reason')}</th>
            </tr></thead>
            <tbody>
              {log.items.map((r) => (
                <tr key={r.id} className="border-t border-line" data-testid={`email-inbox-row-${r.id}`}>
                  <td className="p-2">{r.sender}</td>
                  <td className="p-2 font-semibold">{r.filename}</td>
                  <td className="p-2">{t(`emailInbox.result_${r.result}`)}{r.preview_count > 0 ? ` (${r.preview_count})` : ''}</td>
                  <td className="p-2">{r.staged_count}</td>
                  <td className="p-2">{r.received_at.slice(0, 10)}</td>
                  <td className="p-2 text-mute">{r.reason ?? '—'}</td>
                  <td className="p-2">{r.preview_count > 0 && <button className="btn px-2 py-1 text-xs" data-testid={`email-inbox-preview-${r.id}`} onClick={() => setPreviewId(r.id)}>{t('emailInbox.preview_title')}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      {previewId !== '' && (
        <div data-testid="email-inbox-preview">
          <h3 className="text-sm font-semibold">{t('emailInbox.preview_title')}{preview ? ` — ${preview.filename}` : ''}</h3>
          <p className="text-xs text-mute">{t('emailInbox.preview_note')}</p>
          {preview && preview.sheets.length > 1 && (
            <label className="mt-2 block text-sm">{t('emailInbox.preview_sheet')}
              <select className="input mt-1 block" data-testid="email-inbox-sheet" value={preview.selected_sheet ?? preview.sheets[0]} onChange={(e) => onSheet(e.target.value)}>
                {preview.sheets.map((sh) => <option key={sh} value={sh}>{sh}</option>)}
              </select>
            </label>
          )}
          {preview && (names.length === 0 ? <p className="mt-2 text-sm text-mute">{t('emailInbox.preview_empty')}</p> : (
            <>
              <ul className="mt-2 max-h-48 list-disc overflow-y-auto ps-5 text-sm">{names.map((n) => <li key={n}>{n}</li>)}</ul>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-sm">{t('emailInbox.preview_kind')}
                  <select className="input mt-1 block" data-testid="email-inbox-kind" value={previewKind} onChange={(e) => setPreviewKind(e.target.value as typeof previewKind)}>
                    {(['site', 'contractor', 'user'] as const).map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
                  </select>
                </label>
                <button className="btn btn-primary px-3 py-1 text-sm" data-testid="email-inbox-stage" onClick={onStage}>{t('emailInbox.preview_stage')}</button>
              </div>
            </>
          ))}
        </div>
      )}
    </section>
  );
}
