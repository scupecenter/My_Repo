import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useJobRegistry, useSaveJobRegistry } from '@/api/jobRegistry';
import { useDeployments, useJobRuns } from '@/api/logs';
import { stamp } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { DataTable } from '@/components/DataTable';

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
      <table className="w-full text-sm">
        <caption className="sr-only">{t('logs.job_registry_title')}</caption><tbody>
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
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-job-runs" className="space-y-3">
      <PageHeader title={t('nav.logs.job_runs')} subtitle={t('logs.jobs_subtitle')} settings="job_runs" />
      <JobRegistryPanel />
      {q.isLoading ? <LoadingSkeleton /> : (
        <div className="card overflow-x-auto"><DataTable
          caption={t('nav.logs.job_runs')}
          bodyTestId="jobs-list"
          headClass="border-b border-line bg-card2 text-mute"
          rowClass="border-b border-line"
          rows={q.items}
          rowKey={(j) => j.id}
          rowTestId={(j) => `job-${j.id}`}
          cols={[
            { id: 'name', head: t('logs.j_name'), td: 'mono text-xs', tdAttrs: () => ({ dir: 'ltr' }), cell: (j) => j.name },
            { id: 'started', head: t('logs.j_started'), td: 'mono text-xs', tdAttrs: () => ({ dir: 'ltr' }), cell: (j) => stamp(j.started_at) },
            { id: 'duration', head: t('logs.j_duration'), td: 'mono text-xs', cell: (j) => secs(j.started_at, j.finished_at) },
            { id: 'outcome', head: t('logs.j_outcome'), cell: (j) => <span className={`chip ${TONE[j.outcome]}`} data-testid={`job-outcome-${j.id}`}>{t(`logs.j_${j.outcome}`)}</span> },
            { id: 'rows', head: t('logs.j_rows'), td: 'mono text-xs', cell: (j) => j.rows ?? '—' },
            { id: 'error', head: t('logs.j_error'), td: 'text-lateInk', tdAttrs: () => ({ dir: 'auto' }), cell: (j) => j.error ?? '' },
          ]}
        />{!q.items.length && <EmptyState title={t('logs.empty')} testid="jobs-empty" />}</div>
      )}
      {q.hasNextPage && <div className="text-center"><button className="btn" data-testid="jobs-more" onClick={() => void q.fetchNextPage()}>{t('logs.load_more')}</button></div>}
    </div>
  );
}

export function Deployments() {
  const { t } = useTranslation();
  const q = useDeployments();
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-deployments" className="space-y-3">
      <PageHeader title={t('nav.logs.deployments')} subtitle={t('logs.deps_subtitle')} settings="job_runs" />
      {q.isLoading ? <LoadingSkeleton /> : (
        <div className="card overflow-x-auto"><DataTable
          caption={t('nav.logs.deployments')}
          bodyTestId="deployments-list"
          headClass="border-b border-line bg-card2 text-mute"
          rowClass="border-b border-line align-top"
          rows={q.items}
          rowKey={(d) => d.id}
          rowTestId={(d) => `deployment-${d.id}`}
          cols={[
            { id: 'at', head: t('logs.dp_at'), td: 'mono text-xs', tdAttrs: () => ({ dir: 'ltr' }), cell: (d) => stamp(d.at) },
            { id: 'version', head: t('logs.dp_version'), td: 'mono', cell: (d) => d.version },
            { id: 'sha', head: t('logs.dp_sha'), td: 'mono text-xs', tdAttrs: () => ({ dir: 'ltr' }), cell: (d) => d.git_sha.slice(0, 10) },
            { id: 'migrations', head: t('logs.dp_migrations'), td: 'mono text-xs', tdAttrs: () => ({ dir: 'ltr' }), cell: (d) => (d.migrations.length ? d.migrations.map((m) => <div key={m}>{m}</div>) : '—') },
            { id: 'by', head: t('logs.dp_by'), cell: (d) => d.by },
          ]}
        />{!q.items.length && <EmptyState title={t('logs.empty')} testid="deployments-empty" />}</div>
      )}
      {q.hasNextPage && <div className="text-center"><button className="btn" data-testid="deployments-more" onClick={() => void q.fetchNextPage()}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
