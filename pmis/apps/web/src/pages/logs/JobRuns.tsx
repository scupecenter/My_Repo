import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useJobRegistry, useSaveJobRegistry } from '@/api/jobRegistry';
import { useDeployments, useJobRuns } from '@/api/logs';
import { stamp } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import type { JobRun, Deployment } from '@/api/logs';

const TONE = { ok: 'bg-doneBg text-doneInk', failed: 'bg-lateBg text-lateInk', running: 'bg-openBg text-openInk' } as const;
const secs = (a: string, b: string | null) => (b ? `${Math.round((Date.parse(b) - Date.parse(a)) / 1000)} s` : '—');


/** FR-8 (migration 1097): the scheduler registry — switch a named tick of the scheduler loop on or off (System Admin / admin.settings delegate; everyone else reads). */
function JobRegistryPanel() {
  const { t, i18n } = useTranslation();
  const q = useJobRegistry();
  const save = useSaveJobRegistry();
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  if (q.isLoading || q.isError || !q.data) return null;
  const dirty = Object.entries(off).filter(([code, v]) => v !== (q.data.items.find((r) => r.code === code)?.is_active ?? true));
  return (
    <div className="card space-y-2 p-3" data-testid="job-registry">
      <h2 className="font-semibold">{t('logs.job_registry_title')}</h2>
      <p className="text-xs text-mute">{t('logs.job_registry_sub')}</p>
      <table className="w-full text-sm"><tbody>
        {q.data.items.map((r) => {
          const on = off[r.code] ?? r.is_active;
          return (
            <tr key={r.code} className="border-b border-line" data-testid={`job-registry-${r.code}`}>
              <td className="p-1">{i18n.language.startsWith('ar') ? r.label_ar : r.label_en}</td>
              <td className="mono p-1 text-xs text-mute" dir="ltr">{r.cadence}</td>
              <td className="p-1">
                {q.data.can_edit ? (
                  <button className="btn" data-testid={`job-registry-toggle-${r.code}`} onClick={() => setOff((m) => ({ ...m, [r.code]: !on }))}>
                    {t(on ? 'logs.job_registry_on' : 'logs.job_registry_off')}
                  </button>
                ) : <span className="text-xs text-mute">{t(on ? 'logs.job_registry_on' : 'logs.job_registry_off')}</span>}
              </td>
            </tr>
          );
        })}
      </tbody></table>
      {q.data.can_edit && (
        <div className="flex items-center gap-2">
          <input className="input flex-1" data-testid="job-registry-reason" placeholder={t('logs.job_registry_reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn" data-testid="job-registry-save" disabled={!dirty.length || reason.trim().length < 3 || save.isPending}
            onClick={() => void save.mutateAsync({ version: q.data.version, jobs: dirty.map(([code, is_active]) => ({ code, is_active })), reason: reason.trim() }).then(() => { setOff({}); setReason(''); })}>
            {t('logs.job_registry_save')}
          </button>
        </div>
      )}
    </div>
  );
}

export function JobRuns() {
  const { t } = useTranslation();
  const q = useJobRuns();
  const cols: StdCol<JobRun>[] = [
    { id: 'name', label: t('logs.j_name'), w: 200, pinned: true, cell: (j) => <span className="mono text-xs" dir="ltr">{j.name}</span>, text: (j) => j.name },
    { id: 'started', label: t('logs.j_started'), w: 170, card: 'line', cell: (j) => <span className="mono text-xs" dir="ltr">{stamp(j.started_at)}</span>, text: (j) => stamp(j.started_at) },
    { id: 'duration', label: t('logs.j_duration'), w: 100, card: 'line', cell: (j) => <span className="mono text-xs">{secs(j.started_at, j.finished_at)}</span>, text: (j) => secs(j.started_at, j.finished_at) },
    { id: 'outcome', label: t('logs.j_outcome'), w: 110, card: 'status', cell: (j) => <span className={`chip ${TONE[j.outcome]}`} data-testid={`job-outcome-${j.id}`}>{t(`logs.j_${j.outcome}`)}</span>, text: (j) => t(`logs.j_${j.outcome}`) },
    { id: 'rows', label: t('logs.j_rows'), w: 80, cell: (j) => <span className="mono text-xs">{j.rows ?? '—'}</span>, text: (j) => String(j.rows ?? ''), num: (j) => j.rows },
    { id: 'error', label: t('logs.j_error'), w: 320, cell: (j) => <span className="text-lateInk" dir="auto">{j.error ?? ''}</span>, text: (j) => j.error ?? '' },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-job-runs" className="space-y-3">
      <PageHeader title={t('nav.logs.job_runs')} subtitle={t('logs.jobs_subtitle')} />
      <JobRegistryPanel />
      <StandardTable screen="log-job-runs" testid="jobs" cols={cols} rows={q.items} rowId={(j) => String(j.id)} rowTestId={(j) => `job-${j.id}`} loading={q.isLoading}
        empty={t('logs.empty')} noun="items" exportName="job-runs" hasMore={!!q.hasNextPage} onMore={() => void q.fetchNextPage()} />
      <StandardTable screen="log-job-runs" testid="jobs" cols={cols} rows={q.items} rowId={(j) => String(j.id)} rowTestId={(j) => `job-${j.id}`} loading={q.isLoading}
        empty={t('logs.empty')} noun="items" exportName="job-runs" hasMore={!!q.hasNextPage} onMore={() => void q.fetchNextPage()} />
      <JobRegistryPanel />
    </div>
  );
}

export function Deployments() {
  const { t } = useTranslation();
  const q = useDeployments();
  const cols: StdCol<Deployment>[] = [
    { id: 'at', label: t('logs.dp_at'), w: 170, pinned: true, cell: (d) => <span className="mono text-xs" dir="ltr">{stamp(d.at)}</span>, text: (d) => stamp(d.at) },
    { id: 'version', label: t('logs.dp_version'), w: 110, cell: (d) => <span className="mono">{d.version}</span>, text: (d) => d.version },
    { id: 'sha', label: t('logs.dp_sha'), w: 120, cell: (d) => <span className="mono text-xs" dir="ltr">{d.git_sha.slice(0, 10)}</span>, text: (d) => d.git_sha.slice(0, 10) },
    { id: 'migrations', label: t('logs.dp_migrations'), w: 220, multi: true, cell: (d) => <span className="mono text-xs" dir="ltr">{d.migrations.length ? d.migrations.map((m) => <div key={m}>{m}</div>) : '—'}</span>, text: (d) => d.migrations.join(' ') },
    { id: 'by', label: t('logs.dp_by'), w: 160, cell: (d) => d.by, text: (d) => d.by },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-deployments" className="space-y-3">
      <PageHeader title={t('nav.logs.deployments')} subtitle={t('logs.deps_subtitle')} />
      <StandardTable screen="log-deployments" testid="deployments" cols={cols} rows={q.items} rowId={(d) => String(d.id)} rowTestId={(d) => `deployment-${d.id}`} loading={q.isLoading}
        empty={t('logs.empty')} noun="items" exportName="deployments" hasMore={!!q.hasNextPage} onMore={() => void q.fetchNextPage()} />
    </div>
  );
}
