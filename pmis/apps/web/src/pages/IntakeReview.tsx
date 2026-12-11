import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { DraftRegion } from '@/components/DraftRegion';
import { useDecideIntake, useIntakeQueue, useStageIntake, type IntakeRow } from '@/api/masterImport';
import { usePasteNamesMax } from '@/api/settings';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { parsePastedNames } from '@/lib/pasteNames';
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
  const q = useIntakeQueue(status);
  const stage = useStageIntake();
  const decide = useDecideIntake();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('site');
  const [names, setNames] = useState('');
  const [reason, setReason] = useState('');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [errs, setErrs] = useState<string[]>([]);
  // DI-10 (10212): the pasted text is parsed live into an editable preview. `preview` is null while the list
  // follows the paste; editing or removing a line pins it until the paste or the kind changes again.
  const capQ = usePasteNamesMax();
  const cap = capQ.data?.max_names ?? 500;
  const [preview, setPreview] = useState<string[] | null>(null);
  const parsed = useMemo(() => parsePastedNames(names, kind, cap), [names, kind, cap]);
  const shown = preview ?? parsed.names;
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
    if (!shown.length) return;
    stage.mutate({ kind, values: shown }, {
      onSuccess: (r) => { toast(t('tmap.review_staged', { staged: r.staged, known: r.already_known, waiting: r.already_waiting })); setNames(''); setPreview(null); setErrs([]); },
      onError,
    });
  };
  return (
    <section className="space-y-3" data-testid="intake-review">
      <DraftRegion id="intake-review" scope="pages">
      <p className="text-sm text-mute">{t('tmap.review_hint')}</p>
      <form className="card grid gap-2 p-3 sm:grid-cols-[10rem_1fr_auto]" data-testid="intake-stage-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className="text-sm">{t('tmap.review_kind')}
          <select className="input mt-1 w-full" data-testid="intake-kind" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setPreview(null); }}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
          </select>
        </label>
        <label className="text-sm">{t('tmap.review_names')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="intake-names" value={names} onChange={(e) => { setNames(e.target.value); setPreview(null); }} />
        </label>
        <button className="btn btn-primary self-end px-3 py-1 text-sm" data-testid="intake-stage" disabled={stage.isPending || !shown.length}>{t('tmap.review_stage')}</button>
      </form>
      {names.trim() && (
        <div className="card space-y-2 p-3" data-testid="intake-preview">
          <p className="text-sm" data-testid="intake-paste-count">{t('tmap.paste_count', { found: shown.length, skipped: parsed.skipped })}</p>
          {parsed.capped && <p role="alert" className="text-sm text-lateInk" data-testid="intake-paste-over-limit">{t('tmap.paste_over_limit', { cap, over: parsed.overCap })}</p>}
          {shown.length > 0 && (
            <ul className="space-y-1">
              {shown.map((n, i) => (
                <li key={`${i}-${n}`} className="flex items-center gap-2" data-testid={`intake-preview-item-${i}`}>
                  <input className="input flex-1" aria-label={t('tmap.paste_name', { n: i + 1 })} value={n}
                    onChange={(e) => setPreview(shown.map((x, j) => (j === i ? e.target.value : x)))} />
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`intake-preview-remove-${i}`}
                    onClick={() => setPreview(shown.filter((_, j) => j !== i))} aria-label={t('tmap.paste_remove', { n: i + 1 })}>{t('common.remove')}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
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
      </DraftRegion>
    </section>
  );
}
