import { parsePastedNames } from '@/lib/pasteNames';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { DraftRegion } from '@/components/DraftRegion';
import { useDecideIntake, useIntakeDuplicates, useIntakeInbox, useIntakeQueue, useStageIntake, type IntakeRow } from '@/api/masterImport';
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
  const q = useIntakeQueue(status);
  const stage = useStageIntake();
  const decide = useDecideIntake();
  const inbox = useIntakeInbox();
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<NonNullable<typeof inbox.data> | null>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number]>('site');
  const [names, setNames] = useState('');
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
  const parsed = parsePastedNames(names);
  const send = () => {
    const values = parsed.names;
    if (!values.length) return;
    stage.mutate({ kind, values }, {
      onSuccess: (r) => { toast(t('tmap.review_staged', { staged: r.staged, known: r.already_known, waiting: r.already_waiting })); setNames(''); setErrs([]); },
      onError,
    });
  };
  const sendFile = (f: File | null, dry: boolean) => {
    if (!f) return;
    inbox.mutate({ file: f, dry }, {
      onSuccess: (r) => { setErrs([]); if (r.dry) setPlan(r); else { toast(t('tmap.inbox_staged', { n: r.staged.reduce((a, x) => a + x.staged, 0) })); setPlan(null); setFile(null); } },
      onError,
    });
  };
  return (
    <section className="space-y-3" data-testid="intake-review">
      <DraftRegion id="intake-review" scope="pages">
      <p className="text-sm text-mute">{t('tmap.review_hint')}</p>
      <div className="card space-y-2 p-3" data-testid="intake-inbox">
        <p className="text-sm text-mute">{t('tmap.inbox_hint')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{t('tmap.inbox_file')}
            <input type="file" accept=".xlsx" className="input mt-1 block" data-testid="inbox-file" disabled={inbox.isPending} onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setPlan(null); sendFile(f, true); }} />
          </label>
          {plan?.dry && <button className="btn btn-primary px-3 py-1 text-sm" data-testid="inbox-confirm" disabled={inbox.isPending || !plan.tables.some((x) => !x.skipped_reason)} onClick={() => sendFile(file, false)}>{t('tmap.inbox_confirm')}</button>}
          {plan?.dry && <button className="btn px-3 py-1 text-sm" data-testid="inbox-cancel" onClick={() => { setPlan(null); setFile(null); }}>{t('tmap.inbox_cancel')}</button>}
        </div>
        {plan && (
          <table className="w-full text-sm" data-testid="inbox-plan">
            <thead><tr><th className="text-start">{t('tmap.inbox_table')}</th><th className="text-start">{t('tmap.review_kind')}</th><th className="text-start">{t('tmap.inbox_column')}</th><th className="text-start">{t('tmap.inbox_names')}</th></tr></thead>
            <tbody>
              {plan.tables.map((x, i) => (
                <tr key={i} data-testid={`inbox-table-${i}`}>
                  <td>{x.sheet} / {x.header_row}</td>
                  <td>{x.kind ? t(`tmap.tab_${x.kind}`) : '—'}</td>
                  <td>{x.column ?? '—'}</td>
                  <td>{x.skipped_reason ? t(`tmap.inbox_skip_${x.skipped_reason}`) : x.names}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <form className="card grid gap-2 p-3 sm:grid-cols-[10rem_1fr_auto]" data-testid="intake-stage-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className="text-sm">{t('tmap.review_kind')}
          <select className="input mt-1 w-full" data-testid="intake-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
          </select>
        </label>
        <label className="text-sm">{t('tmap.review_names')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="intake-names" value={names} onChange={(e) => setNames(e.target.value)} />
          {names.trim() && <span className="text-xs text-mute" data-testid="intake-found">{t('tmap.review_found', { n: parsed.names.length, dropped: parsed.dropped })}</span>}
        </label>
        <button className="btn btn-primary self-end px-3 py-1 text-sm" data-testid="intake-stage" disabled={stage.isPending || !parsed.names.length}>{t('tmap.review_stage')}</button>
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
<Duplicates />
      <Duplicates />
    </section>
  );
}

/** DI-5: records that look like one. Only a list: nothing is merged here. */
function Duplicates() {
  const { t } = useTranslation();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('site');
  const [open, setOpen] = useState(false);
  const d = useIntakeDuplicates(kind, open);
  return (
    <div className="card p-3" data-testid="intake-duplicates">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{t('tmap.dup_title')}</h3>
        <select className="input px-2 py-1 text-sm" aria-label={t('tmap.review_kind')} data-testid="dup-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          {KINDS.map((k) => <option key={k} value={k}>{t(`tmap.tab_${k}`)}</option>)}
        </select>
        <button className="btn px-2 py-1 text-xs" data-testid="dup-show" onClick={() => setOpen(true)}>{t('tmap.dup_show')}</button>
      </div>
      <p className="mt-1 text-xs text-mute">{t('tmap.dup_hint')}</p>
      {open && d.isLoading && <LoadingSkeleton />}
      {open && d.data && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm" data-testid="dup-table">
            <tbody>
              {d.data.pairs.map((p) => (
                <tr key={`${p.a_id}:${p.b_id}`} className="border-t border-line">
                  <td className="p-2">{p.a_label} <span className="mono text-mute">({p.a_code})</span></td>
                  <td className="p-2">{p.b_label} <span className="mono text-mute">({p.b_code})</span></td>
                  <td className="p-2">{p.score}</td>
                  <td className="p-2 text-mute">{t(`tmap.dup_why_${p.why}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d.data.pairs.length && <EmptyState title={t('tmap.dup_none')} />}
        </div>
      )}
    </div>
  );
}
