import { OlderTemplateNote } from '@/components/OlderTemplateNote';
import { ArrowRight, Check, Send, ShieldCheck, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { downloadErrorReport, useBatch, useBatches, useBatchRows, useDecideBatch, useImportUndoPlan, useParseJob, useRegisterDefs, useSubmitBatch, useUndoImportBatch, type ImportUndoResult } from '@/api/registers';
import { useUiFeatures } from '@/api/uiFeatures';
import { downloadErrorReport, useBatch, useBatches, useBatchRows, useDecideBatch, useParseJob, useRegisterDefs, useUndoBatch, useSubmitBatch } from '@/api/registers';
import { batchPath, type ImportBatch, type ImportBatchOutcome, type ImportRow, type RegisterDefinition } from '@/api/types';
import { batchTotals, BatchProgress } from '@/components/BatchProgress';
import { BatchEmpty, BatchKpiCards, BatchSkeleton, BatchStepper, BatchToolbar, filterRows, searchRows, SelectionBar, sortRows, type BatchShow, type BatchSort } from '@/components/BatchReview';
import { useBatchValueFormat, type ShowValue } from '@/components/batchFormat';
import { AdminApproveDialog } from '@/components/AdminApproveDialog';
import { RejectDialog } from '@/components/RejectDialog';
import { UploadStaging } from '@/components/UploadStaging';
import { fieldLabel, showValue } from '@/components/RegisterFields';
import { useToast } from '@/components/Toast';
import { useVirtual } from '@/components/useVirtual';
import { useMe } from '@/api/hooks';
import { isAdmin } from '@/lib/perm';
import { registerErrorMessage } from '@/lib/registerErrors';
import { ImportSitesPanel } from '@/components/WorkflowLocks';
import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';


const ACTION_TONE: Record<string, string> = { create: 'bg-doneBg text-doneInk', update: 'bg-openBg text-openInk', unchanged: 'bg-lockBg text-lockInk', error: 'bg-lateBg text-lateInk' };
const DECISION_TONE: Record<string, string> = { approved: 'bg-doneBg text-doneInk', rejected: 'bg-lateBg text-lateInk', pending: 'bg-waitBg text-waitInk', pending_previous_approval: 'bg-lockBg text-lockInk', saved: 'bg-openBg text-openInk' };
const SENT = ['in_approval', 'partially_approved', 'approved', 'rejected', 'in_review'];
/** One file row of a stream batch gives one batch row per touched task, so a row is identified by its number and its task. */
export const rowId = (r: Pick<ImportRow, 'row_no' | 'task_code'>): string => (r.task_code ? `${r.row_no}-${r.task_code}` : String(r.row_no));
const totalRowsOf = (c: ReturnType<typeof batchTotals>) => c.rows;
const humanize = (code: string) => { const s = code.replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };

/** The per-cell diff of one row: the field (by its label), what it was and what the file makes it. A new row lists the values it brings. */
export function RowDiff({ row, def, site, fmt }: { row: ImportRow; def?: RegisterDefinition; site?: boolean; fmt?: ShowValue }) {
  const { t, i18n } = useTranslation();
  const entries = Object.entries(row.diff ?? {});
  if (!entries.length) return <span className="text-mute">—</span>;
  return (
    <ul className="space-y-0.5" data-testid={`batch-diff-${rowId(row)}`}>
      {entries.map(([code, v]) => {
        const f = def?.fields.find((x) => x.code === code);
        // the label in the current language (region name, Yes / No / N/A, scenario, list label); the code stays in the title
        const show = (x: unknown) => { if (fmt) return fmt(code, x).text; return f ? showValue(f, x, i18n.language, t) : x === null || x === undefined || x === '' ? '—' : String(x); };
        const tip = (x: unknown) => (fmt ? fmt(code, x).raw ?? undefined : undefined);
        // a task row: the three dates of the task, or a key of its values (the label of the field when the app has one)
        const label = f ? fieldLabel(f, i18n.language) : row.task_code ? t(`batch.task_field.${code}`, { defaultValue: humanize(code) }) : site ? t(`newSite.field.${code}`, { defaultValue: humanize(code) }) : code;
        return (
          <li key={code} className="flex flex-wrap items-baseline gap-1" data-testid={`batch-diff-${rowId(row)}-${code}`}>
            <span className="font-semibold">{label}</span>
            {row.action === 'create' ? <span className="mono" title={tip(v.new)}>{show(v.new)}</span> : (
              <>
                <span className="mono text-mute line-through" title={tip(v.old)} data-testid={`batch-diff-old-${rowId(row)}-${code}`}>{show(v.old)}</span>
                <ArrowRight size={12} className="rtl:rotate-180" aria-hidden />
                <span className="mono" title={tip(v.new)} data-testid={`batch-diff-new-${rowId(row)}-${code}`}>{show(v.new)}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The reasons per cell of an invalid row: the header of the column, then the plain sentence (the server's own words when the app has none). */
export function RowErrors({ row, site }: { row: ImportRow; site?: boolean }) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-0.5" data-testid={`batch-reason-${rowId(row)}`}>
      {(row.errors ?? []).map((e, i) => (
        <li key={`${e.code}-${i}`} data-testid={`batch-cell-error-${rowId(row)}-${e.field ?? e.code}`}>
          {e.column && <b>{e.column}: </b>}{site ? t(`newSite.err.${e.code}`, { defaultValue: e.message ?? e.code }) : t(`regErrors.${e.code}`, { field: e.column ?? '', defaultValue: e.message ?? e.code })}
        </li>
      ))}
    </ul>
  );
}

/** The warnings of a task row (never blocking): an SLA that is negative or late, a calculated column that was not read, a row that waits for a predecessor. */
export function RowWarnings({ row }: { row: ImportRow }) {
  const { t } = useTranslation();
  if (!row.warnings?.length) return null;
  return (
    <ul className="space-y-0.5 text-waitInk" data-testid={`batch-warnings-${rowId(row)}`}>
      {row.warnings.map((w, i) => (
        <li key={`${w.code}-${i}`} data-testid={`batch-warning-${rowId(row)}-${w.code}`}>
          {w.column && <b>{w.column}: </b>}{t(`batchWarn.${w.code}`, { defaultValue: w.message ?? w.code })}
        </li>
      ))}
    </ul>
  );
}

/** Batch review (RE-05, RE-06): the preview with the diff per cell and the reasons per cell, then send it into the flow, and L2 approves row by row or all at once. */
export function RegisterBatch() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { key: keyParam = '', batchId = '' } = useParams();
  const batch = useBatch(batchId);
  const b = batch.data;
  // 0.15.3: the id of a big upload staged in the background: its progress while it is checked, then what it produced
  const upload = !!b && ((!!b.upload && (b.status === 'parsing' || b.status === 'failed')) || (!!b.upload_id && b.id !== batchId));
  const key = keyParam || b?.register_key || '';
  const stream = b?.stream ?? null;
  const siteBatch = b?.entity === 'site'; // a New sites batch (contract 0.14.0): its rows are site drafts, and a site is created when L2 approves a row
  const rows = useBatchRows(batchId, !!b && !upload);
  const submit = useSubmitBatch(), decide = useDecideBatch(), undo = useUndoBatch();
  const [undoReason, setUndoReason] = useState('');
  const [undoOutcome, setUndoOutcome] = useState<{ voided?: number; corrected?: number; held?: { row_no: number; reason: string }[] } | null>(null);
  const [show, setShow] = useState<BatchShow>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<BatchSort>('row');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reportBusy, setReportBusy] = useState(false);
  const [returning, setReturning] = useState<'all' | 'selected' | string | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const ui = useUiFeatures();
  const admin = isAdmin(useMe(true).data);
  const [outcome, setOutcome] = useState<(ImportBatchOutcome & { held: NonNullable<ImportBatchOutcome['held']>; failed: NonNullable<ImportBatchOutcome['failed']> }) | null>(null);
  const def = useRegisterDefs().data?.find((d) => d.register_key === key);
  const fail = (e: unknown) => { const m = registerErrorMessage(t, e); if (m) toast(m, 'err'); };
  const job = useParseJob(b);
  const fmt = useBatchValueFormat(def);
  const all = rows.items;
  // every number on the page comes from the server counts of the batch, never from the rows that happen to be loaded (the filters below only filter the loaded rows)
  const c = batchTotals(b?.counts ?? {});
  const validN = c.valid, invalidN = c.error, heldN = c.held, decidableN = c.create + c.update, openN = c.pending;
  const held = filterRows(all, 'held');
  const shown = sortRows(searchRows(filterRows(all, show), query), sort);
  const tabCounts: Record<BatchShow, number> = { all: totalRowsOf(c), valid: validN, invalid: Math.max(0, invalidN - (b?.counts.duplicate ?? 0) - (b?.counts.overridden ?? 0)), duplicate: b?.counts.duplicate ?? 0, overridden: b?.counts.overridden ?? 0, held: heldN, warnings: all.filter((r) => !!r.warnings?.length).length };
  const sent = !!b && SENT.includes(b.status);
  // a big batch (a New sites file of ~500 rows) is windowed: only the rows in view are drawn
  const BIG = 300, ROW_H = 76, virtual = shown.length > BIG;
  const viewport = typeof window === 'undefined' ? 640 : Math.max(360, window.innerHeight - 320);
  const v = useVirtual(shown.length, ROW_H, viewport);
  const visible = virtual ? shown.slice(v.start, v.end) : shown;
  const totalRows = c.rows;
  const group = useBatches({ status: '', template_id: '', register_key: '', group_id: b?.group_id ?? '' }, !!b?.group_id);
  const back = <Link className="btn" data-testid="batch-back" to={siteBatch ? '/sites' : stream ? '/templates' : `/registers/${key}`}>{siteBatch ? t('newSite.back') : stream ? t('tpl.back') : t('registers.back')}</Link>;
  const name = siteBatch ? t('batch.site_name') : stream ? t(`tpl.stream_${stream}`, { defaultValue: stream }) : def ? ((i18n.language === 'ar' && def.name_ar) || def.name_en) : key;
  const ok = (r: ImportBatchOutcome | undefined) => { if (r) setOutcome({ ...r, held: r.held ?? [], failed: r.failed ?? [] }); };
  // 0.14.4: a big New sites batch answers 202 `processing`: the page polls and the bar follows the background run
  const send = (x: ImportBatch) => submit.mutate(x, { onSuccess: (r) => { ok(r.outcome); toast(r.status === 'processing' ? t('batch.processing_started') : t('batch.sent')); }, onError: fail });
  const act = (x: ImportBatch, req: Parameters<typeof decide.mutate>[0]['req'], done?: string) =>
    decide.mutate({ batch: x, req }, { onSuccess: (r) => { ok(r.outcome); if (r.status === 'processing') toast(t('batch.processing_started')); else if (done) toast(done); }, onError: fail });

  // P8: only an open row of a sent batch can be ticked; the bar sends the same row decisions as the row buttons
  const decidingOpen = !!b && sent && (b.status === 'in_approval' || b.status === 'partially_approved');
  const selectable = (r: ImportRow) => decidingOpen && (r.action === 'create' || r.action === 'update') && r.decision === 'pending' && !!(r.record_id || stream || siteBatch);
  const pickable = shown.filter(selectable);
  const picks = [...picked].filter((id) => all.some((r) => r.id === id && selectable(r)));
  const toggle = (id: string) => setPicked((p0) => { const n = new Set(p0); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const validOpen = all.filter(selectable);
  const allPicked = pickable.length > 0 && pickable.every((r) => picked.has(r.id));
  const report = () => { setReportBusy(true); downloadErrorReport(batchId).catch(fail).finally(() => setReportBusy(false)); };
  const clearFilters = () => { setShow('all'); setQuery(''); };
  if (batch.isError) return <div data-testid="page-register-batch"><p role="alert" className="text-lateInk">{t('regErrors.not_found')}</p>{back}</div>;
  if (b && upload) return <UploadStaging batch={b} routeId={batchId} />;
  return (
    <div data-testid="page-register-batch" data-status={b?.status}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex-1"><h1 className="text-2xl font-bold">{t('batch.title', { name })}</h1><p className="text-mute">{b?.file_name} {b && `· ${b.template_id} v${b.template_version}`}</p></div>
        <ScreenSettingsLink screen="batch" />
        {back}
      </div>
      {!b ? <><p className="mb-2 text-mute" data-testid="batch-parsing">{t('batch.parsing')}</p><BatchSkeleton /></> : (
        <>
          {!!b.group_id && !!group.data?.items.length && (
            <nav className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="batch-group" aria-label={t('batch.group')}>
              <span className="text-mute">{t('batch.group_hint')}</span>
              {[...group.data.items].sort((x, y) => (x.part_sheet ?? '').localeCompare(y.part_sheet ?? '', 'en') || x.template_id.localeCompare(y.template_id, 'en')).map((p) => (
                <Link key={p.id} to={batchPath(p)} aria-current={p.id === b.id ? 'page' : undefined} data-testid={`batch-group-${p.id}`}
                  className={`chip ${p.id === b.id ? 'bg-accentSoft text-accentText' : 'bg-card2'}`}>{p.stream ? t(`tpl.stream_${p.stream}`, { defaultValue: p.stream }) : p.part_sheet ?? p.register_key ?? p.template_id} · {t(`batchStatus.${p.status}`, { defaultValue: p.status })}</Link>
              ))}
            </nav>
          )}
          <BatchStepper batch={b} />
          {b.older_template && <OlderTemplateNote info={b.older_template} />}
          <BatchProgress batch={b} job={job} site={siteBatch} />
          <BatchKpiCards batch={b} />
          <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="batch-counts">
            <span className="chip bg-lockBg text-lockInk" data-testid="batch-status">{t(`batchStatus.${b.status}`, { defaultValue: b.status })}</span>
            {rows.loadingMore && <span className="chip bg-card2 text-mute" role="status" data-testid="batch-loading-rows">{t('batchProgress.loading_rows', { loaded: all.length, total: totalRows })}</span>}
            {b.historical_load && <span className="chip bg-waitBg text-waitInk" data-testid="batch-historical" title={b.historical_load.reason}>{t('hw.batch_chip', { cutoff: b.historical_load.cutoff_date })}</span>}

          </div>
          {b.status === 'validated' && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md bg-card2 p-3 text-sm">
              <span className="flex-1">{decidableN ? t('batch.ready', { count: decidableN }) : t('batch.none_valid')}</span>
              <button className="btn" data-testid="batch-discard" disabled={decide.isPending} onClick={() => act(b, { action: 'discard', scope: 'all' }, t('batch.discarded_toast'))}><Trash2 size={16} />{t('batch.discard')}</button>
              <button className="btn btn-primary" data-testid="batch-submit" disabled={!decidableN || submit.isPending} onClick={() => send(b)}><Send size={16} />{t('batch.send')}</button>
            </div>
          )}
          {b.status === 'processing' && (
            // 0.14.4: nothing can be sent or decided while the background run works; the buttons come back when it ends
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md bg-card2 p-3 text-sm" data-testid="batch-processing">
              <span className="flex-1" role="status">{t('batchStatus.processing')}</span>
              <button className="btn btn-primary" data-testid="batch-processing-busy" disabled aria-disabled="true"><Send size={16} />{t('batch.processing_busy')}</button>
            </div>
          )}
          {sent && (b.status === 'in_approval' || b.status === 'partially_approved') && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md bg-card2 p-3 text-sm">
              <span className="flex-1" data-testid="batch-approve-hint">{t('batch.approve_hint', { count: openN })}</span>
              {!!heldN && <button className="btn" data-testid="batch-resend" disabled={submit.isPending} onClick={() => send(b)}><Send size={16} />{t('batch.resend')}</button>}
              {admin && stream && !siteBatch && <button className="btn" data-testid="batch-admin-approve" disabled={!openN || decide.isPending} onClick={() => setAdminOpen(true)}><ShieldCheck size={16} />{t('batch.admin_approve')}</button>}
              <button className="btn btn-danger" data-testid="batch-reject-all" disabled={decide.isPending || (!openN && !heldN)} onClick={() => setReturning('all')}><Undo2 size={16} />{t('batch.reject_all')}</button>
              <button className="btn btn-primary" data-testid="batch-approve-all" disabled={!openN || decide.isPending} onClick={() => act(b, { action: 'approve', scope: 'all' }, t('approvals.done'))}><Check size={16} />{t('batch.approve_all', { count: openN })}</button>
            </div>
          )}
          {!!heldN && (
            <div className="mb-3 rounded-md bg-lockBg p-3 text-sm text-lockInk" data-testid="batch-held">
              <p className="font-semibold">{stream ? t('batch.held_title_task', { count: heldN }) : t('batch.held_title', { count: heldN })}</p>
              <p>{stream ? t('batch.held_body_task') : t('batch.held_body')}</p>
              <ul className="mt-1 list-disc ps-5">{held.map((r) => <li key={r.id} data-testid={`batch-held-${rowId(r)}`}><span className="mono">{r.key}</span> {t('batch.row_no', { n: r.row_no })}{r.hold_reason && r.hold_reason !== 'open_version' ? ` · ${t(`batch.hold_${r.hold_reason}`)}` : ''}</li>)}</ul>
            </div>
          )}
          {/* 0.15.4 (migration 0085): the sites of a stream batch with their status and missing data */}
          {stream && b && <ImportSitesPanel source="batch" id={b.id} canManage />}
          {outcome && !!outcome.incomplete && (
            <p className="mb-3 rounded-md bg-waitBg p-3 text-sm text-waitInk" role="status" data-testid="batch-outcome-incomplete">{t('batch.admin_outcome', { approved: outcome.approved ?? 0, incomplete: outcome.incomplete })}</p>
          )}
          {!!b.counts.admin_approved && <span className="sr-only" data-testid="batch-admin-approved-count">{b.counts.admin_approved}</span>}
          {outcome && !!outcome.failed.length && (
            <div role="alert" className="mb-3 rounded-md bg-lateBg p-3 text-sm text-lateInk" data-testid="batch-outcome-failed">
              <p className="font-semibold">{t('batch.failed_title', { count: outcome.failed.length })}</p>
              <ul className="mt-1 list-disc ps-5">{outcome.failed.map((f) => <li key={f.row_id}><span className="mono">{f.key}</span>: {t(`regErrors.${f.code}`, { field: '', defaultValue: f.message ?? f.code })}</li>)}</ul>
            </div>
          )}
          {outcome && !!outcome.held.length && b.status !== 'validated' && (
            <p className="mb-3 rounded-md bg-lockBg p-3 text-sm text-lockInk" data-testid="batch-outcome-held">{t('batch.outcome_held', { count: outcome.held.length })}</p>
          )}
          {/* FR-9 (migration 1098): the loop closes — an applied register batch can be undone (uploader or System Admin, a reason and a step-up; the database undoes row by row) */}
          {b.status === 'applied' && !stream && !siteBatch && (
            <div className="mb-3 space-y-2 rounded-md bg-card2 p-3 text-sm" data-testid="batch-undo-panel">
              <p className="font-semibold">{t('batch.undo_title')}</p>
              <p className="text-mute">{t('batch.undo_body')}</p>
              {undoOutcome ? (
                <p className="rounded-md bg-doneBg p-2 text-doneInk" data-testid="batch-undone">{t('batch.undone', { voided: undoOutcome.voided ?? 0, corrected: undoOutcome.corrected ?? 0 })}</p>
              ) : (
                <div className="flex items-center gap-2">
                  <input className="input flex-1" data-testid="batch-undo-reason" placeholder={t('batch.undo_reason')} value={undoReason} onChange={(e) => setUndoReason(e.target.value)} />
                  <button className="btn btn-danger" data-testid="batch-undo" disabled={undoReason.trim().length < 3 || undo.isPending}
                    onClick={() => undo.mutate({ batch: b, reason: undoReason.trim() }, { onSuccess: (r) => setUndoOutcome((r.outcome ?? {}) as unknown as { voided?: number; corrected?: number; held?: { row_no: number; reason: string }[] }), onError: fail })}>
                    <Undo2 size={16} />{t('batch.undo_button')}
                  </button>
                </div>
              )}
              {!!undoOutcome?.held?.length && (
                <ul className="list-disc ps-5 text-lockInk" data-testid="batch-undo-held">
                  <li className="font-semibold">{t('batch.undo_held', { count: undoOutcome.held.length })}</li>
                  {undoOutcome.held.map((h) => <li key={h.row_no}>{t('batch.row_no', { n: h.row_no })} · {h.reason}</li>)}
                </ul>
              )}
            </div>
          )}
          {b.status === 'approved' && <p className="mb-3 rounded-md bg-doneBg p-3 text-doneInk" data-testid="batch-done">{t('batch.done')}</p>}
          {b.status === 'rejected' && <p className="mb-3 rounded-md bg-lateBg p-3 text-lateInk" data-testid="batch-rejected">{t('batch.rejected')}{b.note ? ` ${b.note}` : ''}</p>}
          {b.status === 'discarded' && <p className="mb-3 rounded-md bg-card2 p-3 text-mute" data-testid="batch-discarded">{t('batch.discarded')}</p>}
          {sent && ['in_approval', 'partially_approved', 'approved'].includes(b.status) && ui.import_undo?.enabled !== false && !undoOpen && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md bg-card2 p-3 text-sm" data-testid="batch-undo-bar">
              <span className="flex-1">{t('batch.undo_title')}</span>
              <button className="btn btn-danger" data-testid="batch-undo" onClick={() => setUndoOpen(true)}><Undo2 size={16} />{t('batch.undo')}</button>
            </div>
          )}
          {undoOpen && <UndoBatchPanel batchId={b.id} onClose={() => setUndoOpen(false)} />}
          <BatchToolbar show={show} onShow={setShow} counts={tabCounts} query={query} onQuery={setQuery} sort={sort} onSort={setSort} onReport={report} reportBusy={reportBusy} reportable={invalidN > 0} />
          {!picks.length && invalidN > 0 && validOpen.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-sm" data-testid="batch-partial">
              <span className="flex-1">{t('batchReview.partial_note', { valid: validOpen.length, invalid: invalidN })}</span>
              <button type="button" className="btn btn-primary" data-testid="batch-accept-valid" disabled={decide.isPending}
                onClick={() => act(b, { action: 'approve', scope: 'rows', rows: validOpen.map((r) => ({ row_id: r.id, decision: 'approved' as const })) }, t('approvals.done'))}><Check size={14} aria-hidden />{t('batchReview.accept_valid', { count: validOpen.length })}</button>
            </div>
          )}
          <SelectionBar count={picks.length} busy={decide.isPending}
            onClear={() => setPicked(new Set())}
            onApprove={() => { const ids = picks; setPicked(new Set()); act(b, { action: 'approve', scope: 'rows', rows: ids.map((row_id) => ({ row_id, decision: 'approved' as const })) }, t('approvals.done')); }}
            onReturn={() => setReturning('selected')} />
          <div className={`card overflow-x-auto ${virtual ? 'max-h-[70vh] overflow-y-auto' : ''}`} data-testid="batch-scroller" data-loaded={all.length} data-total={totalRows} onScroll={virtual ? v.onScroll : undefined}>
            <table className="w-full min-w-[820px] text-sm" data-testid="batch-table">
              <thead className="bg-card2 text-mute"><tr>{decidingOpen && <th className="w-8 p-2"><input type="checkbox" data-testid="batch-select-all" aria-label={t('batchReview.select_all')} checked={allPicked} disabled={!pickable.length} onChange={() => setPicked(allPicked ? new Set() : new Set(pickable.map((r) => r.id)))} /></th>}{['row', 'key', 'result', 'changes', 'reason', 'decision', ''].map((c) => <th key={c} className="p-2 text-start">{c ? t(`batch.col_${c}`) : ''}</th>)}</tr></thead>
              <tbody>
                {virtual && v.start > 0 && <tr aria-hidden style={{ height: v.start * ROW_H }} />}
                {visible.map((r) => {
                  const canDecide = sent && (b.status === 'in_approval' || b.status === 'partially_approved') && (r.action === 'create' || r.action === 'update');
                  return (
                    <tr key={r.id} className="border-t border-line align-top" data-testid={`batch-row-${rowId(r)}`} data-action={r.action} data-decision={r.decision} data-source={r.source_ref ?? ''}>
                      {decidingOpen && <td className="p-2">{selectable(r) ? <input type="checkbox" data-testid={`batch-select-${rowId(r)}`} aria-label={t('batchReview.select_row', { n: r.row_no })} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /> : null}</td>}
                      <td className="mono p-2">{r.source_ref && b.group_id ? r.source_ref : r.row_no}</td>
                      <td className="mono p-2 font-semibold">{r.key ?? '—'}</td>
                      <td className="p-2"><span className={`chip ${ACTION_TONE[r.action]}`}>{t(`batch.action_${r.action}`)}</span></td>
                      <td className="p-2">{r.action === 'error' ? <span className="text-mute">—</span> : <RowDiff row={r} def={def} site={siteBatch} fmt={fmt} />}</td>
                      <td className="p-2 text-lateInk">
                        {r.action === 'error' ? <RowErrors row={r} site={siteBatch} /> : r.note ? <span className="text-mute" data-testid={`batch-note-${rowId(r)}`}>{r.note}</span> : !r.warnings?.length ? '—' : null}
                        <RowWarnings row={r} />
                      </td>
                      <td className="p-2">{r.action === 'error' ? '—' : r.action === 'unchanged' ? <span className="text-mute">{t('batch.skipped')}</span>
                        : <span className={`chip ${DECISION_TONE[r.decision]}`} data-testid={`batch-decision-${rowId(r)}`}>{r.decision === 'pending_previous_approval' && r.hold_reason && r.hold_reason !== 'open_version' ? t(`batch.hold_${r.hold_reason}`) : t(`batch.decision_${r.decision}`)}</span>}</td>
                      <td className="p-2">
                        <span className="flex flex-wrap gap-1">
                          {r.record_id && <Link className="btn px-2 py-0.5 text-xs" data-testid={`batch-open-record-${rowId(r)}`} to={`/registers/${key}?record=${r.record_id}`}>{t('batch.open_record')}</Link>}
                          {siteBatch && r.site_id && <Link className="btn px-2 py-0.5 text-xs" data-testid={`batch-open-site-${rowId(r)}`} to={`/sites/${r.site_id}`}>{t('batch.open_site')}</Link>}
                          {r.task_id && r.site_id && <Link className="btn px-2 py-0.5 text-xs" data-testid={`batch-open-task-${rowId(r)}`} to={`/sites/${r.site_id}?task=${r.task_id}`}>{t('batch.open_task')}</Link>}
                          {canDecide && r.decision === 'pending' && (r.record_id || stream || siteBatch) && (
                            <>
                              <button className="btn px-2 py-0.5 text-xs" data-testid={`batch-row-approve-${rowId(r)}`} disabled={decide.isPending} onClick={() => act(b, { action: 'approve', scope: 'rows', rows: [{ row_id: r.id, decision: 'approved' }] }, t('approvals.done'))}><Check size={12} />{t('approvals.approve')}</button>
                              <button className="btn btn-danger px-2 py-0.5 text-xs" data-testid={`batch-row-reject-${rowId(r)}`} disabled={decide.isPending} onClick={() => setReturning(r.id)}><Undo2 size={12} />{t('batch.return')}</button>
                            </>
                          )}
                          {canDecide && r.decision === 'pending_previous_approval' && (
                            <button className="btn btn-danger px-2 py-0.5 text-xs" data-testid={`batch-row-reject-${rowId(r)}`} disabled={decide.isPending} onClick={() => setReturning(r.id)}><Undo2 size={12} />{t('batch.return')}</button>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {virtual && v.end < shown.length && <tr aria-hidden style={{ height: (shown.length - v.end) * ROW_H }} />}
              </tbody>
            </table>
            {!rows.isSuccess && !rows.isError && <BatchSkeleton />}
            {rows.complete && !shown.length && <BatchEmpty show={show} query={query} onClear={clearFilters} />}
          </div>
          <AdminApproveDialog open={adminOpen} count={openN} busy={decide.isPending} onClose={() => setAdminOpen(false)}
            onSend={(note) => { setAdminOpen(false); act(b, { action: 'admin_approve', scope: 'all', note }, t('batch.admin_done')); }} />
          <RejectDialog open={returning !== null} title={returning === 'all' ? t('batch.reject_all_title') : returning === 'selected' ? t('batchReview.return_selected_title', { count: picks.length }) : t('batch.return_row_title')} onClose={() => setReturning(null)}
            onSend={(note) => {
              const target = returning; setReturning(null);
              if (!target) return;
              if (target === 'selected') { const ids = picks; setPicked(new Set()); act(b, { action: 'reject', scope: 'rows', rows: ids.map((row_id) => ({ row_id, decision: 'rejected' as const, note })), note }); return; }
              act(b, target === 'all' ? { action: 'reject', scope: 'all', note } : { action: 'reject', scope: 'rows', rows: [{ row_id: target, decision: 'rejected', note }], note });
            }} />
        </>
      )}
    </div>
  );
}

const UNDO_STEPS = ['discard_staged', 'withdraw', 'restore', 'retire', 'skip_changed', 'none'] as const;

/** DI-14 step 2: undo the whole batch through the existing flows. The plan first (per row), then a reason, then what ran and the rows that were left. Task rows and site drafts stay out, as the door says. */
function UndoBatchPanel({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const plan = useImportUndoPlan(batchId);
  const undo = useUndoImportBatch(batchId);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<ImportUndoResult | null>(null);
  const p = plan.data;
  const ok = reason.trim().length >= 3;
  return (
    <div className="mb-3 space-y-3 rounded-md bg-card2 p-3 text-sm" data-testid="batch-undo-panel">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">{t('batch.undo_title')}</h2>
        <button className="btn px-2 py-0.5 text-xs" data-testid="batch-undo-close" onClick={onClose}>{t('batch.undo_close')}</button>
      </div>
      {result ? (
        <>
          <p role="status" data-testid="batch-undo-result">{t('batch.undo_result', { voided: result.voided, restored: result.restore_submitted, discarded: result.discarded ? t('batch.undo_result_discarded') : '' })}</p>
          {!!result.left.length && (
            <div>
              <p className="font-semibold" data-testid="batch-undo-left-title">{t('batch.undo_left_title', { count: result.left.length })}</p>
              <ul className="mt-1 list-disc ps-5">
                {result.left.map((l) => <li key={`${l.sheet}-${l.row_no}`} data-testid={`batch-undo-left-${l.sheet}-${l.row_no}`}><span className="mono">{l.sheet}</span> {t('batch.row_no', { n: l.row_no })} · {l.reason}</li>)}
              </ul>
            </div>
          )}
        </>
      ) : !p ? (
        <p className="text-mute" data-testid="batch-undo-loading">{t('common.loading')}</p>
      ) : (
        <>
          <p className="text-mute">{t('batch.undo_note')}</p>
          <div className="flex flex-wrap gap-2" data-testid="batch-undo-counts">
            {UNDO_STEPS.map((k) => <span key={k} className="chip bg-card" data-testid={`batch-undo-count-${k}`}>{t(`batch.undo_plan_${k}`)}: {p.counts[k]}</span>)}
          </div>
          {!!p.items.length && (
            <ul className="max-h-48 space-y-0.5 overflow-y-auto" data-testid="batch-undo-items">
              {p.items.map((it) => (
                <li key={`${it.sheet}-${it.row_no}`} data-testid={`batch-undo-item-${it.sheet}-${it.row_no}`}>
                  <span className="mono">{it.sheet}</span> {t('batch.row_no', { n: it.row_no })}{it.row_key ? <> · <span className="mono">{it.row_key}</span></> : null} · {t(`batch.undo_plan_${it.plan}`)}{it.reason ? ` · ${it.reason}` : ''}
                </li>
              ))}
            </ul>
          )}
          <label className="block font-semibold">{t('batch.undo_reason')}
            <input className="input mt-1 w-full font-normal" data-testid="batch-undo-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('batch.undo_reason_hint')} />
          </label>
          {!p.can_undo && <p className="text-mute" data-testid="batch-undo-cannot">{t('batch.undo_plan_none')}</p>}
          <button className="btn btn-danger" data-testid="batch-undo-run" disabled={!ok || !p.can_undo || undo.isPending}
            onClick={() => undo.mutate(reason.trim(), { onSuccess: (r) => setResult(r), onError: (e) => { const m = registerErrorMessage(t, e); if (m) toast(m, 'err'); } })}>
            <Undo2 size={16} />{undo.isPending ? t('batch.undo_running') : t('batch.undo_run')}
          </button>
        </>
      )}
    </div>
  );
}
