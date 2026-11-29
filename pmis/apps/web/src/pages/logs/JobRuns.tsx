import { useTranslation } from 'react-i18next';
import { useDeployments, useJobRuns } from '@/api/logs';
import { stamp } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import type { JobRun, Deployment } from '@/api/logs';

const TONE = { ok: 'bg-doneBg text-doneInk', failed: 'bg-lateBg text-lateInk', running: 'bg-openBg text-openInk' } as const;
const secs = (a: string, b: string | null) => (b ? `${Math.round((Date.parse(b) - Date.parse(a)) / 1000)} s` : '—');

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
      <StandardTable screen="log-job-runs" testid="jobs" cols={cols} rows={q.items} rowId={(j) => String(j.id)} rowTestId={(j) => `job-${j.id}`} loading={q.isLoading}
        empty={t('logs.empty')} noun="items" exportName="job-runs" hasMore={!!q.hasNextPage} onMore={() => void q.fetchNextPage()} />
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
