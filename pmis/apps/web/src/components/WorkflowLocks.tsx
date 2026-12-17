import { Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useImportSites, useSetWorkflowLocks, type LocksTarget } from '@/api/sites';
import type { SiteDataGap } from '@/api/types';
import { errText, FormDialog } from './FormDialog';
import { useToast } from './Toast';
import { ScreenSettingsLink } from './ScreenSettingsLink';
import { LoadingSkeleton } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';

/**
 * Contract 0.15.4 (migration 0085): the per-site workflow locks. Locked (the default) = a task waits for its predecessors and for the gate in front of its
 * stage; Open = dates in any order (L1/L2, documents and validation still apply; an approval that bypasses a lock is flagged "Admin override").
 * Switching needs a System Admin or the delegated right to unlock for the region, a reason and a step-up (the server decides; the button shows for `can_manage`).
 */
export function LocksDialog({ target, locked, onClose, testid = 'locks-dialog', count }: { target: LocksTarget; locked: boolean; onClose: () => void; testid?: string; count?: number }) {
  const { t } = useTranslation();
  const toast = useToast();
  const m = useSetWorkflowLocks();
  return (
    <FormDialog open onClose={onClose} testid={testid} title={t(locked ? 'locks.lock_title' : 'locks.open_title', { count: count ?? 1 })} busy={m.isPending}
      error={m.isError ? errText(m.error, t) : null} submitLabel={t(locked ? 'locks.lock' : 'locks.open')}
      onSubmit={(reason) => m.mutate({ target, locked, reason }, { onSuccess: (r) => { toast(t('locks.done', { count: r.changed })); onClose(); } })}>
      <p className="text-sm text-mute" data-testid={`${testid}-note`}>{t(locked ? 'locks.lock_note' : 'locks.open_note')}</p>
    </FormDialog>
  );
}

/** The chip of the site page header ("Locks: on / off") and, for an authorized user, the toggle. */
export function LocksChip({ siteId, locked, canManage }: { siteId: string; locked: boolean; canManage: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`chip ${locked ? 'bg-lockBg text-lockInk' : 'bg-waitBg text-waitInk'}`} data-testid="site-locks-chip" data-locked={locked} title={t(locked ? 'locks.on_title' : 'locks.off_title')}>
        {locked ? <Lock size={12} className="me-1" aria-hidden /> : <LockOpen size={12} className="me-1" aria-hidden />}{t(locked ? 'locks.on' : 'locks.off')}
      </span>
      <ScreenSettingsLink screen="site_locks" />
      {canManage && <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="site-locks-toggle" onClick={() => setOpen(true)}>{t(locked ? 'locks.open' : 'locks.lock')}</button>}
      {open && <LocksDialog target={{ site_id: siteId }} locked={!locked} onClose={() => setOpen(false)} testid="site-locks-dialog" />}
    </span>
  );
}

/** One line per missing value (the title of the chip and the list of the import status page). */
function gapLines(t: (k: string, o?: Record<string, unknown>) => string, items: SiteDataGap[] | undefined): string[] {
  return (items ?? []).map((g) => (g.kind === 'missing_actual_date' ? t('locks.gap_task', { task: g.task_code, next: g.successor_code }) : t('locks.gap_field', { field: t(`locks.field_${g.field}`, { defaultValue: g.field ?? '' }) })));
}

/** "Data gaps": the missing required values of a site (the title lists them). */
export function DataGapsChip({ count, items, testid = 'site-data-gaps' }: { count: number; items?: SiteDataGap[]; testid?: string }) {
  const { t } = useTranslation();
  if (!count) return null;
  const lines = (items ?? []).map((g) => (g.kind === 'missing_actual_date' ? t('locks.gap_task', { task: g.task_code, next: g.successor_code }) : t('locks.gap_field', { field: t(`locks.field_${g.field ?? 'other'}`, { defaultValue: g.field ?? '' }) })));
  return <span className="chip bg-lateBg text-lateInk" data-testid={testid} title={lines.join('\n') || undefined}>{t('locks.gaps', { count })}</span>;
}

/** The status of every site of a Master import run or of a batch, with its missing data (warnings and data gaps), a filter, and "lock them again". */
export function ImportSitesPanel({ source, id, canManage }: { source: 'run' | 'batch'; id: string; canManage?: boolean }) {
  const { t } = useTranslation();
  const [only, setOnly] = useState(false);
  const [lock, setLock] = useState(false);
  const q = useImportSites(source, id, only);
  const items = q.data?.items ?? [];
  const anyOpen = items.some((s) => !s.workflow_locks);
  return (
    <section className="card mt-4 p-3" data-testid="import-sites">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="me-auto font-semibold">{t('locks.sites_title')}</h2>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="import-sites-gaps-only" checked={only} onChange={(e) => setOnly(e.target.checked)} />{t('locks.gaps_only')}</label>
        {canManage && anyOpen && <button type="button" className="btn px-2 py-1 text-xs" data-testid="import-sites-lock-all" onClick={() => setLock(true)}><Lock size={14} />{t('locks.lock_all')}</button>}
      </div>
      {q.isLoading ? <LoadingSkeleton rows={3} /> : !items.length ? <p className="text-mute" data-testid="import-sites-empty">{t('locks.sites_empty')}</p> : (
        <StandardTable screen="workflow-locks" testid="import-sites" cols={([
          { id: 'code', label: t('sites.code'), w: 110, cell: (s) => <Link className="mono text-link" to={`/sites/${s.site_id}`}>{s.site_code}</Link>, text: (s) => s.site_code },
          { id: 'status', label: t('sites.status'), w: 110, cell: (s) => <>{t(`status.${s.overall_status}`)}</>, text: (s) => t(`status.${s.overall_status}`) },
          { id: 'stream', label: t('locks.stream'), w: 110, cell: (s) => <>{s.current_stream ?? '—'}</>, text: (s) => s.current_stream ?? '' },
          { id: 'milestone', label: t('locks.milestone'), w: 130, cell: (s) => <>{s.next_milestone ? t(`stage.${s.next_milestone}`, { defaultValue: s.next_milestone }) : '—'}</>, text: (s) => s.next_milestone ?? '' },
          { id: 'done', label: t('locks.done'), w: 90, cell: (s) => <span className="mono">{s.done_tasks}/{s.total_tasks}</span>, text: (s) => `${s.done_tasks}/${s.total_tasks}` },
          { id: 'column', label: t('locks.column'), w: 90, cell: (s) => <span data-testid={`import-site-locks-${s.site_code}`}>{t(s.workflow_locks ? 'locks.on' : 'locks.off')}</span>, text: (s) => t(s.workflow_locks ? 'locks.on' : 'locks.off') },
          { id: 'missing', label: t('locks.missing'), w: 240, multi: true, cell: (s) => <span data-testid={`import-site-missing-${s.site_code}`}>{s.warnings + s.data_gaps > 0 ? <>
            <span className="chip bg-lateBg text-lateInk" title={gapLines(t, s.data_gap_items).join('\n') || undefined}>{t('locks.missing_n', { warnings: s.warnings, gaps: s.data_gaps })}</span>
            {(s.data_gap_items ?? []).length > 0 && <ul className="mt-1 list-disc ps-4 text-xs text-mute" data-testid={`import-site-gaps-${s.site_code}`}>{gapLines(t, s.data_gap_items).map((l) => <li key={l}>{l}</li>)}</ul>}
          </> : '—'}</span>, text: (s) => String(s.warnings + s.data_gaps) },
        ] as StdCol<NonNullable<ReturnType<typeof useImportSites>['data']>['items'][number]>[])} rows={items} rowId={(s) => s.site_id} rowTestId={(s) => `import-site-${s.site_code}`}
          empty={t('locks.sites_empty')} exportName="workflow-locks" noun="sites" />
      )}
      {lock && <LocksDialog target={source === 'run' ? { master_run_id: id } : { import_batch_id: id }} locked onClose={() => setLock(false)} testid="import-sites-lock-dialog" count={items.length} />}
    </section>
  );
}
