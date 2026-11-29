import { useTranslation } from 'react-i18next';
import { useDeployments, useJobRuns } from '@/api/logs';
import { stamp } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { DataTable } from '@/components/DataTable';

const TONE = { ok: 'bg-doneBg text-doneInk', failed: 'bg-lateBg text-lateInk', running: 'bg-openBg text-openInk' } as const;
const secs = (a: string, b: string | null) => (b ? `${Math.round((Date.parse(b) - Date.parse(a)) / 1000)} s` : '—');

export function JobRuns() {
  const { t } = useTranslation();
  const q = useJobRuns();
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-job-runs" className="space-y-3">
      <PageHeader title={t('nav.logs.job_runs')} subtitle={t('logs.jobs_subtitle')} />
      {q.isLoading ? <LoadingSkeleton /> : (
        <div className="card overflow-x-auto"><DataTable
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
      <PageHeader title={t('nav.logs.deployments')} subtitle={t('logs.deps_subtitle')} />
      {q.isLoading ? <LoadingSkeleton /> : (
        <div className="card overflow-x-auto"><DataTable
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
