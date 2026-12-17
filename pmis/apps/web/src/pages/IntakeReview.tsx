import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { DraftRegion } from '@/components/DraftRegion';
import { useDecideIntake, useIntakeQueue, useStageIntake, type IntakeRow } from '@/api/masterImport';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { registerErrorMessage } from '@/lib/registerErrors';
import { StandardTable, type StdCol } from '@/components/StandardTable';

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
  const onError = (e: unknown) => setErrs(errorLines(e).length ? errorLines(e) : [registerErrorMessage(t, e)]);
  if (q.isLoading) return <LoadingSkeleton />;
  if (q.error instanceof ApiError && q.error.status === 403) return <EmptyState title={t('tmap.review_forbidden')} />;
  if (!q.data) return <ErrorState onRetry={() => void q.refetch()} />;
  const items = q.data.items;
  const cols: StdCol<IntakeRow>[] = [
    { id: 'pick', label: '', w: 44, action: true, cell: (r) => (pending ? <input type="checkbox" aria-label={r.value} data-testid={`intake-pick-${r.id}`} checked={!!sel[r.id]} onChange={(e) => setSel({ ...sel, [r.id]: e.target.checked })} /> : null), text: () => '' },
    { id: 'value', label: t('tmap.review_col_value'), w: 220, cell: (r) => <span className="font-semibold">{r.value}</span>, text: (r) => r.value },
    { id: 'kind', label: t('tmap.review_col_kind'), w: 120, cell: (r) => t(`tmap.tab_${r.kind}`), text: (r) => t(`tmap.tab_${r.kind}`) },
    { id: 'best', label: t('tmap.review_col_best'), w: 220, cell: (r) => (r.candidates[0] ? `${r.candidates[0].label} (${r.candidates[0].code})` : '—'), text: (r) => (r.candidates[0] ? `${r.candidates[0].label} (${r.candidates[0].code})` : '') },
    { id: 'score', label: t('tmap.review_col_score'), w: 80, end: true, cell: (r) => r.top_score ?? '—', text: (r) => String(r.top_score ?? '') },
    { id: 'why', label: t('tmap.review_col_why'), w: 180, cell: (r) => <span className="text-mute">{r.candidates[0] ? t(`tmap.review_why_${r.candidates[0].reason}`) : ''}</span>, text: (r) => (r.candidates[0] ? t(`tmap.review_why_${r.candidates[0].reason}`) : '') },
    { id: 'decision', label: t('tmap.review_col_decision'), w: 140, cell: (r) => <span className={`chip ${r.preselected ? 'bg-doneBg text-doneInk' : 'bg-lateBg text-lateInk'}`}>{t(`tmap.review_decision_${r.decision}`)}</span>, text: (r) => t(`tmap.review_decision_${r.decision}`) },
  ];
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
          <select className="input mt-1 w-full" data-testid="intake-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
          </select>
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
      {errs.length > 0 && <ul className="text-sm text-lateInk" role="alert">{errs.map((e) => <li key={e}>{e}</li>)}</ul>}
      <div>
        {!!items.length && (
          <StandardTable screen="intake-review" testid="intake-table" noun="items" cols={cols} rows={items}
            rowId={(r) => r.id} rowTestId={(r) => `intake-row-${r.id}`}
            rowAttrs={(r) => ({ 'data-preselected': r.preselected ? 'true' : 'false' })} export={false} />
        )}
        {!items.length && <EmptyState title={t('tmap.review_empty')} />}
      </div>
      </DraftRegion>
    </section>
  );
}
