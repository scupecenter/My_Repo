import { UnifiedFilter } from '@/components/UnifiedFilter';
import { decodeFilter, encodeFilter } from '@/api/views';
import { InfoBanner } from '@/components/InfoBanner';
import { DataHubTabs } from '@/components/DataHubTabs';
import { FormDialog } from '@/components/FormDialog';
import { FileDown, FileSpreadsheet, FileUp, Play, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import type { ImportBatch } from '@/api/types';
import {
  downloadOriginal, exportDiffs, useApplyRun, useMasterDiffs, useMasterRun, useMasterRuns, useResolveDiff, useSetRunLinkage, useUploadLegacyMaster,
  type DiffFilters, type PmoLinkage, type MasterImportDiff, type MasterImportOutcome, type MasterImportRun, type MasterImportRunProgress,
} from '@/api/masterImport';
import { useHistoricalOffer } from '@/api/historicalWaiver';
import { useRegions } from '@/api/sites';
import { BatchProgress } from '@/components/BatchProgress';
import { ImportSitesPanel } from '@/components/WorkflowLocks';
import { HistoricalLoadOption, historicalReady, NO_HISTORICAL, type HistoricalChoice } from '@/components/HistoricalLoadOption';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { DateInput } from '@/components/DateInput';
import { registerErrorMessage } from '@/lib/registerErrors';

const KINDS = ['diff', 'missing_in_pmis', 'missing_in_master', 'exception'];
const RESOLUTIONS = ['open', 'pmis_correct', 'master_correct', 'fixed', 'ignored'];
const KIND_TONE: Record<string, string> = { diff: 'bg-waitBg text-waitInk', missing_in_pmis: 'bg-lateBg text-lateInk', missing_in_master: 'bg-openBg text-openInk', exception: 'bg-lateBg text-lateInk' };
const num = (o: Record<string, unknown> | undefined, k: string): number => Number((o ?? {})[k] ?? 0);

/**
 * Q1 and Q211 (contract 0.12.8): the admin-only legacy import of the real Site Master and the comparison report. The upload is identified
 * and compared by the server; nothing changes until an admin applies the run (reason and step-up), and then every task goes through the normal batch flow.
 */
export function ReconciliationPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const runId = sp.get('run') ?? undefined;
  const [projectFilter, setProjectFilter] = useState('');
  const runs = useMasterRuns(projectFilter.trim() || undefined);
  const upload = useUploadLegacyMaster();
  const [file, setFile] = useState<File | null>(null);
  // 9704: the mandatory PMO linkage, required before a run can be created or applied
  const [linkage, setLinkage] = useState<PmoLinkage>({ project_ref: '', plan_item_ref: '', pmo_request_ref: '', responsible_ref: '', due_date: '' });
  const linkageOk = Object.values(linkage).every((v) => v.trim() !== '');
  const [error, setError] = useState<{ text: string; detail?: string; reason?: string } | null>(null);
  const open = (id: string) => setSp((p) => { const n = new URLSearchParams(p); n.set('run', id); return n; }, { replace: true });
  const send = () => {
    if (!file || !linkageOk) return;
    setError(null);
    upload.mutate({ file, linkage }, {
      // 0.15.3: a big Master is compared in the background (status staging): the run opens at once with its progress
      onSuccess: (r) => { setFile(null); toast(r.status === 'staging' ? t('mi.uploaded_staging') : t('mi.uploaded')); open(r.id); },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'upload_processing' && typeof e.problem.run_id === 'string') { setFile(null); toast(t('mi.already_staging')); open(e.problem.run_id); return; }
        setError({ text: registerErrorMessage(t, e), detail: e instanceof ApiError ? e.problem.detail : undefined, reason: e instanceof ApiError ? String(e.problem.reason ?? '') : undefined });
      },
    });
  };
  const forbidden = runs.error instanceof ApiError && runs.error.status === 403;

  return (
    <div data-testid="page-reconciliation">
      <PageHeader title={t('mi.title')} subtitle={t('mi.subtitle')} settings="master_import" />
      <DataHubTabs />
      {forbidden ? <EmptyState testid="mi-forbidden" title={t('mi.forbidden')} /> : (
        <>
          <section className="card mb-4 space-y-2 p-4" aria-labelledby="mi-up">
            <h2 id="mi-up" className="text-lg font-bold">{t('mi.upload_title')}</h2>
            <ul className="list-disc space-y-1 ps-5 text-sm text-mute">
              <li>{t('mi.rule_identify')}</li>
              <li>{t('mi.rule_nothing')}</li>
              <li>{t('mi.rule_kept')}</li>
              <li>{t('mi.rule_pmis_files')}</li>
            </ul>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor="mi-file" className="text-sm font-semibold">{t('mi.file')}</label>
                <input id="mi-file" type="file" accept=".xlsx" data-testid="mi-file" className="input mt-1" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(null); }} />
              </div>
              <button className="btn btn-primary" data-testid="mi-upload" disabled={!file || !linkageOk || upload.isPending} onClick={send}><FileUp size={16} />{t('mi.upload')}</button>
            </div>
            <div className="grid gap-2 sm:grid-cols-5" data-testid="mi-linkage">
              {(['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_ref'] as const).map((k) => (
                <label key={k} className="text-sm">{t(`mi.link_${k}`)}
                  <input className="input mt-1" data-testid={`mi-link-${k}`} value={linkage[k]} required
                    onChange={(e) => setLinkage({ ...linkage, [k]: e.target.value })} />
                </label>
              ))}
              <label className="text-sm">{t('mi.link_due_date')}
                <DateInput className="input mono mt-1" data-testid="mi-link-due_date" value={linkage.due_date} required
                  onChange={(e) => setLinkage({ ...linkage, due_date: e.target.value })} />
              </label>
            </div>
            {error && (
              <div role="alert" data-testid="mi-upload-error" data-reason={error.reason ?? ''} className="rounded-md bg-lateBg p-3 text-sm text-lateInk">
                <p className="font-semibold">{t(`mi.reject_${error.reason}`, { defaultValue: error.text })}</p>
                {error.detail && <p className="mt-1" data-testid="mi-upload-detail">{error.detail}</p>}
                <p className="mt-1 text-xs">{t('tpl.rejection_logged')}</p>
              </div>
            )}
          </section>

          <section className="mb-4" aria-labelledby="mi-runs">
            <div className="mb-2 flex flex-wrap items-end gap-2">
              <h2 id="mi-runs" className="text-lg font-bold">{t('mi.runs')}</h2>
              <label className="text-sm">{t('mi.link_project_ref')}
                <input className="input ms-2 w-48" data-testid="mi-filter-project" value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)} />
              </label>
            </div>
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm" data-testid="mi-runs-table">
                <thead className="bg-card2 text-mute"><tr>{['file', 'hash', 'status', 'project', 'rows', 'diffs', 'exceptions', 'uploaded'].map((c) => <th key={c} className="p-2 text-start">{t(`mi.col_${c}`)}</th>)}</tr></thead>
                <tbody>
                  {(runs.data?.items ?? []).map((r) => (
                    <tr key={r.id} data-testid={`mi-run-${r.id}`} data-status={r.status} tabIndex={0} className={`cursor-pointer border-t border-line hover:bg-hover ${r.id === runId ? 'bg-accentSoft' : ''}`}
                      onClick={() => open(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') open(r.id); }}>
                      <td className="p-2 font-semibold">{r.file_name}</td>
                      <td className="mono p-2 text-mute">{r.file_sha256.slice(0, 12)}</td>
                      <td className="p-2"><span className={`chip ${r.status === 'applied' ? 'bg-doneBg text-doneInk' : r.status === 'failed' ? 'bg-lateBg text-lateInk' : r.status === 'staging' || r.status === 'applying' ? 'bg-openBg text-openInk' : 'bg-waitBg text-waitInk'}`}>{t(`mi.status_${r.status}`)}</span></td>
                      <td className="p-2" data-testid={`mi-run-project-${r.id}`}>{r.project_ref ?? '—'}</td>
                      <td className="p-2">{num(r.summary, 'rows')}</td>
                      <td className="p-2">{num(r.summary, 'diffs')}</td>
                      <td className="p-2">{num(r.summary, 'exceptions')}</td>
                      <td className="p-2 text-mute">{r.created_by?.display_name ?? '—'} · {r.created_at.slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {runs.isLoading && <LoadingSkeleton />}
              {runs.isSuccess && !runs.data.items.length && <EmptyState testid="mi-no-runs" title={t('mi.no_runs')} />}
              {runs.isError && !forbidden && <ErrorState onRetry={() => void runs.refetch()} />}
            </div>
          </section>
          {runId && <RunDetail id={runId} />}
        </>
      )}
    </div>
  );
}

/** 9704: a legacy run without the mandatory linkage sets it here; apply stays refused until then. */
function LinkageForm({ run }: { run: MasterImportRun }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetRunLinkage();
  const [linkage, setLinkage] = useState<PmoLinkage>({ project_ref: '', plan_item_ref: '', pmo_request_ref: '', responsible_ref: '', due_date: '' });
  const ok = Object.values(linkage).every((v) => v.trim() !== '');
  return (
    <form className="card grid gap-2 p-3 sm:grid-cols-5" data-testid="mi-linkage-form"
      onSubmit={(e) => { e.preventDefault(); if (ok) save.mutate({ id: run.id, linkage }, { onSuccess: () => toast(t('mi.linkage_saved')) }); }}>
      {(['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_ref'] as const).map((k) => (
        <label key={k} className="text-sm">{t(`mi.link_${k}`)}
          <input className="input mt-1" data-testid={`mi-set-link-${k}`} value={linkage[k]} required
            onChange={(e) => setLinkage({ ...linkage, [k]: e.target.value })} />
        </label>
      ))}
      <label className="text-sm">{t('mi.link_due_date')}
        <DateInput className="input mono mt-1" data-testid="mi-set-link-due_date" value={linkage.due_date} required
          onChange={(e) => setLinkage({ ...linkage, due_date: e.target.value })} />
      </label>
      <button type="submit" className="btn btn-primary" data-testid="mi-linkage-save" disabled={!ok || save.isPending}>{t('mi.linkage_save')}</button>
      {save.isError && <p role="alert" className="text-sm text-lateInk">{registerErrorMessage(t, save.error)}</p>}
    </form>
  );
}

/**
 * 0.14.6: the staged batches of a big apply are sent in the background. While they run, the same bar as a batch page (BatchProgress, phase processing) shows the
 * rows done and the tasks submitted; the page reads the run again every 3 s. When they end, one line says what was sent and what failed.
 */
function RunProgress({ p }: { p: MasterImportRunProgress }) {
  const { t } = useTranslation();
  if (p.state === 'running') {
    const batch = {
      id: 'mi-run', template_id: 'TPL-MASTER', template_version: 0, version: 0, status: 'processing', stream: 'master', counts: {},
      progress: { job_id: 'mi-run', kind: 'submit', batch_kind: 'stream', action: null, state: 'running', rows_total: p.rows_total, rows_done: p.rows_done, percent: p.percent,
        submitted: p.submitted ?? 0, approved: p.approved ?? 0, failed: p.failed ?? 0 },
    } as unknown as ImportBatch;
    return (
      <div data-testid="mi-run-progress" data-state={p.state}>
        <BatchProgress batch={batch} />
        <p className="text-xs text-mute" data-testid="mi-run-progress-batches">{t('mi.progress_batches', { running: p.batches_running ?? 0, total: p.batches })}</p>
      </div>
    );
  }
  return (
    <p className={`card p-3 text-sm ${p.state === 'failed' || (p.failed ?? 0) > 0 ? 'text-lateInk' : ''}`} role="status" data-testid="mi-run-progress" data-state={p.state}>
      {p.state === 'failed' ? t('mi.progress_failed', { done: p.rows_done, total: p.rows_total }) : t('mi.progress_done', { submitted: p.submitted ?? 0, saved: p.saved ?? 0, failed: p.failed ?? 0, total: p.rows_total })}
    </p>
  );
}

/**
 * 0.15.3: a big Master is compared in the background, 100 rows per transaction. The bar follows the rows compared; the page reads the run again every 3 s and
 * shows the differences when the comparison ends. A comparison that could not end says why (the run cannot be applied; upload the file again).
 */
function RunStaging({ r }: { r: MasterImportRun }) {
  const { t } = useTranslation();
  const p = r.staging;
  if (r.status === 'failed') {
    return <p role="alert" className="card p-3 text-sm text-lateInk" data-testid="mi-staging-failed">{t('mi.staging_failed')}{p?.error ? ` ${p.error}` : ''}</p>;
  }
  if (r.status !== 'staging') return null;
  const total = p?.rows_total ?? 0, done = p?.rows_done ?? 0, pct = p?.percent ?? 0;
  const label = t('mi.staging_rows', { pct, done, total });
  return (
    <section className="card p-3" data-testid="mi-staging" aria-busy="true" aria-label={t('mi.staging_title')}>
      <p id="mi-staging-label" className="mb-1 text-sm font-semibold" data-testid="mi-staging-label">{label}</p>
      <div role="progressbar" aria-labelledby="mi-staging-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={label}
        className="relative h-3 w-full overflow-hidden rounded-full bg-card2" data-testid="mi-staging-bar">
        <span className="block h-full rounded-full bg-open motion-fill" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-xs text-mute" role="status">{t('mi.staging_note')}</p>
    </section>
  );
}

/**
 * 0.15.5: a big Master is applied in the background, in one transaction (all or nothing). While it runs the page reads the run every 3 s; a refused background
 * apply puts the run back to previewed with its error, and the file can be applied again.
 */
function RunApplying({ r }: { r: MasterImportRun }) {
  const { t } = useTranslation();
  const p = r.applying;
  if (r.status === 'previewed' && p?.state === 'failed') {
    return <p role="alert" className="card p-3 text-sm text-lateInk" data-testid="mi-applying-failed">{t('mi.applying_failed')}{p.error ? ` ${p.error}` : ''}</p>;
  }
  if (r.status !== 'applying') return null;
  // 0.15.73: with create_sites, the sites of the file are created first (25 per transaction), then the file is applied
  const creating = p?.phase === 'create_sites';
  const total = p?.create_total ?? null;
  const done = p?.create_done ?? 0;
  const label = creating ? (total === null ? t('mi.applying_create_sites_staging') : t('mi.applying_create_sites', { done, total }))
    : t('mi.applying_running', { sites: p?.sites_total ?? 0 });
  const pct = creating && total ? Math.min(100, Math.round((100 * done) / total)) : null;
  return (
    <section className="card p-3" data-testid="mi-applying" aria-busy="true" aria-label={t('mi.applying_title')}>
      <p id="mi-applying-label" className="mb-1 text-sm font-semibold" data-testid="mi-applying-label">{label}</p>
      <div role="progressbar" aria-labelledby="mi-applying-label" aria-valuetext={label} {...(pct !== null ? { 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 } : {})}
        className="relative h-3 w-full overflow-hidden rounded-full bg-card2" data-testid="mi-applying-bar">
        {pct !== null
          ? <span className="absolute inset-y-0 start-0 block rounded-full bg-open" style={{ width: `${pct}%` }} />
          : <span className="absolute inset-y-0 start-0 block w-1/3 animate-pulse rounded-full bg-open" />}
      </div>
      <p className="mt-2 text-xs text-mute" role="status">{t('mi.applying_note')}</p>
    </section>
  );
}

function RunDetail({ id }: { id: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const run = useMasterRun(id);
  const [f0, setF] = useState<DiffFilters>({ kind: '', reason: '', resolution: '', site_code: '' });
  const [adv, setAdv] = useState('');
  const f: DiffFilters = { ...f0, filter: adv || undefined };
  const diffs = useMasterDiffs(id, f);
  const [applying, setApplying] = useState<false | 'apply' | 'reapply'>(false);
  // 0.15.36 (owner decision 2026-11-17): a file another run already applied may be re-applied with direct approval, by a System Admin while the waiver is open
  const reapplyOffer = useHistoricalOffer(run.data?.status === 'previewed' && !!run.data?.applied_before);
  const [resolving, setResolving] = useState<MasterImportDiff | null>(null);
  if (run.isLoading) return <LoadingSkeleton />;
  if (!run.data) return <ErrorState onRetry={() => void run.refetch()} />;
  const r = run.data;
  const s = r.structure as Record<string, unknown>;
  const moved = (s.moved as unknown[] | undefined) ?? [];
  const missing = (s.missing as { header: string }[] | undefined) ?? [];
  const sheetsMissing = (s.register_sheets_missing as string[] | undefined) ?? [];
  const down = (p: Promise<string>) => p.then((n) => toast(t('grid.downloaded', { name: n })), (e) => toast(registerErrorMessage(t, e), 'err'));
  return (
    <section className="space-y-3" aria-labelledby="mi-run-title" data-testid="mi-run-detail">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="mi-run-title" className="text-lg font-bold">{r.file_name}</h2>
        <span className="mono text-xs text-mute" data-testid="mi-run-sha">{r.file_sha256}</span>
        <span className="ms-auto flex flex-wrap gap-1">
          <button className="btn px-2 py-1 text-xs" data-testid="mi-export" onClick={() => void down(exportDiffs(r.id, f))}><FileSpreadsheet size={14} />{t('mi.export')}</button>
          {r.has_file && <button className="btn px-2 py-1 text-xs" data-testid="mi-original" onClick={() => void down(downloadOriginal(r.id))}><FileDown size={14} />{t('mi.original')}</button>}
          {r.status === 'previewed' && <button className="btn btn-primary px-2 py-1 text-xs" data-testid="mi-apply" onClick={() => setApplying('apply')}><Play size={14} />{t('mi.apply')}</button>}
          {r.status === 'previewed' && r.applied_before && reapplyOffer && (
            <button className="btn px-2 py-1 text-xs" data-testid="mi-reapply" onClick={() => setApplying('reapply')}><RotateCcw size={14} />{t('mi.reapply')}</button>
          )}
        </span>
      </div>
      <div className="card grid gap-2 p-3 text-sm sm:grid-cols-2" data-testid="mi-structure">
        <p data-testid="mi-identified">{s.identified ? t('mi.identified', { found: Number(s.columns_found), expected: Number(s.columns_expected) }) : t('mi.not_identified')}</p>
        <p>{t('mi.summary', { rows: num(r.summary, 'rows'), sites: num(r.summary, 'sites_matched'), unknown: num(r.summary, 'sites_unknown'), matches: num(r.summary, 'matches'), compared: num(r.summary, 'cells_compared') })}</p>
        {moved.length > 0 && <p data-testid="mi-moved">{t('mi.moved', { count: moved.length })}</p>}
        {missing.length > 0 && <p data-testid="mi-missing">{t('mi.missing', { list: missing.slice(0, 5).map((m) => m.header).join(', ') })}</p>}
        {sheetsMissing.length > 0 && <p className="text-mute">{t('mi.sheets_missing', { list: sheetsMissing.join(', ') })}</p>}
        <p className="text-mute">{t('mi.staff', { mapped: num(r.summary, 'staff_mapped'), rows: num(r.summary, 'staff_rows') })}</p>
        {r.status === 'previewed' && r.applied_before && (
          <p data-testid="mi-applied-before" className="text-waitInk sm:col-span-2">
            {t('mi.applied_before', { run: r.applied_before.run_id.slice(0, 8), date: r.applied_before.applied_at ? new Date(r.applied_before.applied_at).toLocaleDateString() : '' })}
          </p>
        )}
        {r.status === 'applied' && <p data-testid="mi-applied" className="font-semibold">{t('mi.applied', { mode: t(`mi.mode_${r.apply_mode}`), reason: r.apply_reason ?? '' })}</p>}
      </div>
      <div className="card grid gap-1 p-3 text-sm sm:grid-cols-5" data-testid="mi-run-linkage">
        <p>{t('mi.link_project_ref')}: <b>{r.project_ref ?? '—'}</b></p>
        <p>{t('mi.link_plan_item_ref')}: <b>{r.plan_item_ref ?? '—'}</b></p>
        <p>{t('mi.link_pmo_request_ref')}: <b>{r.pmo_request_ref ?? '—'}</b></p>
        <p>{t('mi.link_responsible_ref')}: <b>{r.responsible_ref ?? '—'}</b></p>
        <p>{t('mi.link_due_date')}: <b>{r.due_date ?? '—'}</b></p>
      </div>
      {(!r.project_ref || !r.plan_item_ref || !r.pmo_request_ref || !r.responsible_ref || !r.due_date) && <LinkageForm run={r} />}
      <RunStaging r={r} />
      <RunApplying r={r} />
      {r.progress && <RunProgress p={r.progress} />}
      {r.outcome && <RunOutcome o={r.outcome} />}

      <div role="toolbar" className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" aria-label={t('mi.col_kind')} data-testid="mi-filter-kind" value={f0.kind} onChange={(e) => setF({ ...f0, kind: e.target.value })}>
          <option value="">{t('mi.all_kinds')}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`mi.kind_${k}`)}</option>)}
        </select>
        <select className="input w-auto" aria-label={t('mi.col_resolution')} data-testid="mi-filter-resolution" value={f0.resolution} onChange={(e) => setF({ ...f0, resolution: e.target.value })}>
          <option value="">{t('mi.all_resolutions')}</option>
          {RESOLUTIONS.map((k) => <option key={k} value={k}>{t(`mi.res_${k}`)}</option>)}
        </select>
        <input className="input w-40" aria-label={t('mi.col_site')} placeholder={t('mi.col_site')} data-testid="mi-filter-site" value={f0.site_code} onChange={(e) => setF({ ...f0, site_code: e.target.value })} />
        <UnifiedFilter screen="master-diffs" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[960px] text-sm" data-testid="mi-diffs-table">
          <thead className="bg-card2 text-mute"><tr>{['site', 'source', 'column', 'field', 'master', 'pmis', 'kind', 'reason', 'resolution', ''].map((c) => <th key={c} className="p-2 text-start">{c ? t(`mi.col_${c}`) : ''}</th>)}</tr></thead>
          <tbody>
            {(diffs.data?.items ?? []).map((d) => (
              <tr key={d.id} className="border-t border-line" data-testid={`mi-diff-${d.id}`} data-kind={d.kind} data-reason={d.reason}>
                <td className="mono p-2">{d.site_code ?? '—'}</td>
                <td className="mono p-2 text-mute">{d.source_ref ?? '—'}</td>
                <td className="mono p-2">{d.master_col ?? '—'}</td>
                <td className="p-2">{d.header ?? d.field ?? '—'}</td>
                <td className="p-2">{d.master_value ?? '—'}</td>
                <td className="p-2">{d.sham_value ?? '—'}</td>
                <td className="p-2"><span className={`chip ${KIND_TONE[d.kind] ?? ''}`}>{t(`mi.kind_${d.kind}`)}</span></td>
                <td className="p-2 text-mute">{t(`mi.reason_${d.reason}`, { defaultValue: d.reason })}
                  {d.reason === 'site_not_in_pmis' && <span className="block text-xs" data-testid="mi-diff-create-hint">{t('mi.reason_site_not_in_pmis_hint')}</span>}</td>
                <td className="p-2">{t(`mi.res_${d.resolution}`)}{d.resolution_note && <span className="block text-xs text-mute">{d.resolution_note}</span>}</td>
                <td className="p-2"><button className="btn px-2 py-1 text-xs" data-testid={`mi-resolve-${d.id}`} onClick={() => setResolving(d)}>{t('mi.resolve')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {diffs.isLoading && <LoadingSkeleton />}
        {diffs.isSuccess && !diffs.data.items.length && <EmptyState testid="mi-no-diffs" title={t('mi.no_diffs')} />}
      </div>
      {/* 0.15.4 (migration 0085): every site of the file with its status and its missing data; the sites opened by a historical load are locked again here */}
      {r.status === 'applied' && <ImportSitesPanel source="run" id={r.id} canManage />}
      {applying && <ApplyDialog run={r} reapply={applying === 'reapply'} onClose={() => setApplying(false)} />}
      {resolving && <ResolveDialog diff={resolving} onClose={() => setResolving(null)} />}
    </section>
  );
}

/** 0.15.11: the batches of the applied run (the Master sheet by stream, and each register sheet loaded), with their counts, and the sheets skipped. */
function RunOutcome({ o }: { o: MasterImportOutcome }) {
  const { t } = useTranslation();
  const batches = o.batches ?? [];
  const skipped = ((o.skipped ?? []) as { sheet?: string; ref?: string; reason?: string; detail?: string }[]).filter((s) => s.sheet !== 'Master');
  const cs = o.create_sites;
  if (!batches.length && !skipped.length && !cs) return null;
  return (
    <section className="card p-3 text-sm" aria-labelledby="mi-outcome-title" data-testid="mi-outcome">
      <h3 id="mi-outcome-title" className="mb-2 font-semibold">{t('mi.outcome_title')}</h3>
      {cs && (
        <div className="mb-3 space-y-1" data-testid="mi-outcome-sites">
          <h4 className="font-semibold">{t('mi.outcome_sites_title')}</h4>
          <p data-testid="mi-outcome-sites-counts">{t('mi.outcome_sites_counts', { created: cs.created_count, skipped: cs.skipped_count })}
            {cs.batch_id && <a className="ms-2 underline" href={`/templates/batches/${cs.batch_id}`} data-testid="mi-outcome-sites-batch">{t('mi.outcome_sites_batch')}</a>}</p>
          {cs.skipped.length > 0 && (
            <ul className="list-disc ps-5 text-mute" data-testid="mi-outcome-sites-skipped">
              {cs.skipped.map((x, i) => <li key={i}>{t('mi.outcome_sites_skipped', { row: x.row_no ?? '', site: x.site_code ?? '', reason: x.reason ?? x.code ?? '' })}</li>)}
            </ul>
          )}
        </div>
      )}
      <table className="w-full text-sm">
        <thead className="text-mute"><tr>{['part', 'rows', 'approved', 'errors', 'skipped'].map((c) => <th key={c} className="p-1 text-start">{t(`mi.outcome_${c}`)}</th>)}</tr></thead>
        <tbody>
          {batches.map((b) => (
            <tr key={b.id} className="border-t border-line" data-testid={`mi-outcome-${b.kind === 'register' ? b.ref : `stream-${b.ref}`}`}>
              <td className="p-1">{b.kind === 'register' ? t('mi.outcome_register', { sheet: b.sheet ?? b.ref }) : t('mi.outcome_stream', { ref: b.ref })}
                {b.queued && <span className="ms-1 chip">{t('mi.outcome_queued')}</span>}</td>
              <td className="p-1">{b.rows ?? '—'}</td>
              <td className="p-1">{b.approved ?? 0}</td>
              <td className="p-1">{b.errors ?? 0}</td>
              <td className="p-1">{b.skipped ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {skipped.length > 0 && (
        <ul className="mt-2 list-disc ps-5 text-mute" data-testid="mi-outcome-skipped">
          {skipped.map((s, i) => <li key={i}>{t('mi.outcome_sheet_skipped', { sheet: s.sheet ?? s.ref ?? '', reason: s.detail ?? s.reason ?? '' })}</li>)}
        </ul>
      )}
    </section>
  );
}

function ApplyDialog({ run, reapply = false, onClose }: { run: MasterImportRun; reapply?: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const apply = useApplyRun();
  const [mode, setMode] = useState<'submit' | 'draft'>('submit');
  // 0.15.36 (owner decision 2026-11-17): re-apply a file already applied, with direct approval (System Admin, waiver open, reason, step-up); the server says
  // `already_applied` when a plain apply is refused, and the dialog then offers the re-apply
  const [reapplyMode, setReapplyMode] = useState(reapply);
  const [alreadyApplied, setAlreadyApplied] = useState(false);
  const [reason, setReason] = useState('');
  // Q462 (0.14.3): "historical load: accept without documents", for a System Admin while the waiver is open; a draft has no document check
  const offer = useHistoricalOffer(mode === 'submit');
  const [hist, setHist] = useState<HistoricalChoice>(reapply ? { on: true, reason: '' } : NO_HISTORICAL);
  // 0.15.11 (owner decision 2026-11-12): approve the submitted tasks of the historical load directly, as an admin override (no L2); only with the historical option
  const [directChoice, setDirect] = useState(false);
  const direct = !!offer && hist.on && (directChoice || reapplyMode);
  // 0.15.11 (owner decision 2026-11-12, "Everything from the one file"): also load the register sheets of the same file; only with the historical option
  const [registersChoice, setRegisters] = useState(reapply);
  const registers = !!offer && hist.on && registersChoice;
  // 0.15.73 (owner request 2026-11-25): create the sites of the file that are not in Sham EPM first; offered by the server to a System Admin or the holder
  // of both L1 and L2 of the Matrix row site_creation (the database checks it again), disabled with the reason otherwise
  const csOffer = run.create_sites_offer;
  const missingSites = num(run.summary, 'missing_in_pmis');
  const regions = useRegions();
  const [createSites, setCreateSites] = useState(false);
  const csAllowed = !!csOffer?.allowed && missingSites > 0;
  const holderRegions = (csOffer?.regions ?? []).map((id) => regions.data?.find((x) => x.id === id)?.name_en ?? String(id)).join(', ');
  const [err, setErr] = useState<string | null>(null);
  const go = () => apply.mutate({ run, mode, reason, ...(offer && hist.on ? { historical_load: { reason: hist.reason.trim(), ...(direct ? { approve_directly: true } : {}), ...(registers ? { registers: true } : {}),
    ...(reapplyMode && direct ? { reapply: true } : {}) } } : {}), ...(createSites && csAllowed ? { create_sites: true } : {}) }, {
    onSuccess: (r) => {
      const approved = (r.outcome?.batches ?? []).reduce((n, b) => n + (b.approved ?? 0), 0);
      toast(r.status === 'applying' ? t('mi.applying_queued') : r.progress?.state === 'running' ? t('mi.applied_processing')
        : r.outcome?.create_sites ? t('mi.sites_created_toast', { count: r.outcome.create_sites.created_count })
        : r.outcome?.reapply ? t('mi.reapplied_toast', { count: approved, discarded: r.outcome.discarded?.length ?? 0 })
          : r.outcome?.approve_directly ? t('mi.approved_directly_toast', { count: approved }) : t('mi.applied_toast', { count: r.outcome?.batches?.length ?? 0 }));
      onClose();
    },
    onError: (e) => {
      setAlreadyApplied(e.code === 'invalid_transition' && e.problem.already_applied === true);
      setErr(e.problem.detail ?? registerErrorMessage(t, e));
    },
  });
  const toReapply = () => { setReapplyMode(true); setMode('submit'); setHist((h) => ({ ...h, on: true })); setRegisters(true); setErr(null); setAlreadyApplied(false); };
  return (
    <FormDialog open onClose={onClose} title={t(reapplyMode ? 'mi.reapply_title' : 'mi.apply_title')} description={t('mi.apply_hint', { count: num(run.summary, 'applicable') })} testid="mi-apply-dialog" withReason={false}
      submitTestid="mi-apply-confirm" errorTestid="mi-apply-error" error={err} submitLabel={t(reapplyMode ? 'mi.reapply' : 'mi.apply')}
      disabled={reason.trim().length < 3 || apply.isPending || (!!offer && !historicalReady(hist)) || (reapplyMode && (!offer || !hist.on))} onSubmit={go}>
          {reapplyMode && <p role="note" className="rounded-md border border-line bg-waitBg p-2 text-xs text-lateInk" data-testid="mi-reapply-note">{t('mi.reapply_note')}</p>}
          <fieldset className="space-y-1 text-sm">
            <legend className="font-semibold">{t('mi.mode')}</legend>
            {(['submit', 'draft'] as const).map((m) => (
              <label key={m} className="flex items-center gap-2"><input type="radio" name="mi-mode" value={m} data-testid={`mi-mode-${m}`} checked={mode === m} disabled={reapplyMode && m === 'draft'} onChange={() => setMode(m)} />{t(`mi.mode_${m}`)}</label>
            ))}
          </fieldset>
          {offer && <HistoricalLoadOption waiver={offer} value={hist} onChange={setHist} testid="hl" />}
          {offer && hist.on && (
            <div className="space-y-1 rounded-md border border-line bg-waitBg p-3 text-sm" data-testid="mi-direct-option">
              <label className="flex items-start gap-2">
                <input type="checkbox" data-testid="mi-approve-directly" checked={directChoice || reapplyMode} disabled={reapplyMode} onChange={(e) => setDirect(e.target.checked)} />
                <span className="font-semibold text-waitInk">{t('mi.approve_directly')}</span>
              </label>
              {(directChoice || reapplyMode) && <InfoBanner tone="notice" inline testid="mi-approve-directly-warn">{t('mi.approve_directly_warn')}</InfoBanner>}
              <label className="flex items-start gap-2 pt-1">
                <input type="checkbox" data-testid="mi-load-registers" checked={registersChoice} onChange={(e) => setRegisters(e.target.checked)} />
                <span>{t('mi.load_registers')}</span>
              </label>
              {registersChoice && <p role="note" className="text-xs text-mute" data-testid="mi-load-registers-note">{t('mi.load_registers_note')}</p>}
            </div>
          )}
          <div className="space-y-1 rounded-md border border-line p-3 text-sm" data-testid="mi-create-sites-option">
            <label className="flex items-start gap-2">
              <input type="checkbox" data-testid="mi-create-sites" checked={createSites && csAllowed} disabled={!csAllowed}
                aria-describedby="mi-create-sites-note" onChange={(e) => setCreateSites(e.target.checked)} />
              <span className="font-semibold">{t('mi.create_sites')}</span>
            </label>
            <p id="mi-create-sites-note" className="text-xs text-mute" data-testid="mi-create-sites-note">
              {!csOffer?.allowed ? t('mi.create_sites_disabled', { reason: csOffer?.reason ?? '' })
                : missingSites === 0 ? t('mi.create_sites_none')
                  : t('mi.create_sites_hint', { count: missingSites })}
            </p>
            {csAllowed && createSites && (
              <p role="note" className="text-xs text-waitInk" data-testid="mi-create-sites-who">
                {csOffer?.admin ? t('mi.create_sites_who_admin') : t('mi.create_sites_who_holder', { regions: holderRegions })}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="mi-reason" className="text-sm font-semibold">{t('mi.reason')}</label>
            <textarea id="mi-reason" className="input mt-1 w-full" data-testid="mi-apply-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {alreadyApplied && !reapplyMode && offer && (
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="mi-reapply-offer" onClick={toReapply}><RotateCcw size={14} />{t('mi.reapply_offer')}</button>
          )}
    </FormDialog>
  );
}

function ResolveDialog({ diff, onClose }: { diff: MasterImportDiff; onClose: () => void }) {
  const { t } = useTranslation();
  const resolve = useResolveDiff();
  const [resolution, setResolution] = useState<string>(diff.resolution === 'open' ? 'pmis_correct' : diff.resolution);
  const [note, setNote] = useState(diff.resolution_note ?? '');
  const [err, setErr] = useState<string | null>(null);
  const needsNote = resolution !== 'open';
  return (
    <FormDialog open onClose={onClose} title={t('mi.resolve_title', { site: diff.site_code ?? '', column: diff.master_col ?? '' })} description={t('mi.resolve_hint')} testid="mi-resolve-dialog" withReason={false}
      submitTestid="mi-resolve-save" disabled={(needsNote && note.trim().length < 3) || resolve.isPending} error={err}
      onSubmit={() => resolve.mutate({ id: diff.id, resolution, note: note.trim() || undefined }, { onSuccess: onClose, onError: (e) => setErr(e.problem.detail ?? registerErrorMessage(t, e)) })}>
      <select className="input w-full" aria-label={t('mi.col_resolution')} data-testid="mi-resolution" value={resolution} onChange={(e) => setResolution(e.target.value)}>
        {RESOLUTIONS.map((k) => <option key={k} value={k}>{t(`mi.res_${k}`)}</option>)}
      </select>
      <textarea className="input w-full" aria-label={t('mi.note')} placeholder={t('mi.note')} data-testid="mi-resolve-note" value={note} onChange={(e) => setNote(e.target.value)} />
    </FormDialog>
  );
}
