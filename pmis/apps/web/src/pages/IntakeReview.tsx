import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { DraftRegion } from '@/components/DraftRegion';
import { useDecideIntake, useIntakeQueue, useStageIntake, type IntakeRow } from '@/api/masterImport';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { registerErrorMessage } from '@/lib/registerErrors';
import { splitPastedColumns } from '@/lib/pasteColumns';
import { parsePastedNames } from '@/lib/pasteNames';
import { PasteTemplates } from '@/components/PasteTemplates';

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
  const [column, setColumn] = useState(0);
  const columns = useMemo(() => splitPastedColumns(names, column), [names, column]);
  const shown = useMemo(() => parsePastedNames(columns.text, kind), [columns, kind]);
  const [reason, setReason] = useState('');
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
    const values = shown;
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
          <select className="input mt-1 w-full" data-testid="intake-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
          </select>
        </label>
        <label className="text-sm">{t('tmap.review_names')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="intake-names" value={names} onChange={(e) => { setNames(e.target.value); setColumn(0); }} />
        </label>
        <button type="submit" className="btn btn-primary self-end px-3 py-1 text-sm" data-testid="intake-stage" disabled={stage.isPending || !names.trim()}>{t('tmap.review_stage')}</button>
      </form>
      {columns.multi && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p data-testid="intake-paste-first-column">{t('tmap.paste_first_column', { columns: columns.columns })}</p>
          <label>{t('tmap.paste_column')}
            <select className="input ml-2" data-testid="intake-paste-column" value={column} onChange={(e) => setColumn(Number(e.target.value))}>
              {Array.from({ length: columns.columns }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
            </select>
          </label>
        </div>
      )}
      <PasteTemplates names={shown} kind={kind} onLoad={(ns) => { setNames(ns.join('\n')); setColumn(0); }} />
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
