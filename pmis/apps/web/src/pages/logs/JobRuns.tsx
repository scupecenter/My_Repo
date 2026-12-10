import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useJobRegistry, useSaveJobRegistry } from '@/api/jobRegistry';
import { useDeployments, useJobRuns, type JobRun } from '@/api/logs';
import { stamp } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

const TONE = { ok: 'bg-doneBg text-doneInk', failed: 'bg-lateBg text-lateInk', running: 'bg-openBg text-openInk' } as const;
/** ML-07: where the thing a job worked on can be seen (read only; the target page keeps its own access rules). */
const JOB_LINK: Record<string, string> = {
  alert_rules: '/settings/alerts/rules', security_alerts: '/admin/logs/alerts', daily_plan: '/my-work/daily-plan', daily_digest: '/inbox', weekly_digest: '/inbox',
  link_triggers: '/settings/alerts/rules', backup_check: '/admin/logs/alerts', log_purge: '/admin/logs/system',
};
function JobDetail({ j }: { j: JobRun }) {
  const { t } = useTranslation();
  const entries = Object.entries(j.detail ?? {});
  if (!entries.length && !j.host) return <span className="text-mute">—</span>;
  const to = JOB_LINK[j.name];
  return (
    <details data-testid={`job-detail-${j.id}`}>
      <summary className="cursor-pointer text-xs underline decoration-dotted">{t('logs.j_detail')}</summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {entries.map(([k, v]) => (<div key={k} className="contents"><dt className="mono text-mute" dir="ltr">{k}</dt><dd className="mono" dir="ltr">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd></div>))}
        {j.host && <div className="contents"><dt className="mono text-mute">host</dt><dd className="mono" dir="ltr">{j.host}</dd></div>}
      </dl>
      {to && <Link className="mt-1 inline-block text-xs underline" to={to} data-testid={`job-detail-link-${j.id}`}>{t('logs.j_open')}</Link>}
    </details>
  );
}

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
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-job-runs" className="space-y-3">
      <PageHeader title={t('nav.logs.job_runs')} subtitle={t('logs.jobs_subtitle')} settings="job_runs" />
      <JobRegistryPanel />
      {q.isLoading ? <LoadingSkeleton /> : (
        <div className="card overflow-x-auto"><table className="w-full text-sm">
          <thead className="border-b border-line bg-card2 text-mute"><tr>{['name', 'started', 'duration', 'outcome', 'rows', 'detail', 'error'].map((k) => <th key={k} className="p-2 text-start">{t(`logs.j_${k}`)}</th>)}</tr></thead>
          <tbody data-testid="jobs-list">
            {q.items.map((j) => (
              <tr key={j.id} className="border-b border-line" data-testid={`job-${j.id}`}>
                <td className="mono p-2 text-xs" dir="ltr">{j.name}</td><td className="mono p-2 text-xs" dir="ltr">{stamp(j.started_at)}</td><td className="mono p-2 text-xs">{secs(j.started_at, j.finished_at)}</td>
                <td className="p-2"><span className={`chip ${TONE[j.outcome]}`} data-testid={`job-outcome-${j.id}`}>{t(`logs.j_${j.outcome}`)}</span></td>
                <td className="mono p-2 text-xs">{j.rows ?? '—'}</td><td className="p-2"><JobDetail j={j} /></td><td className="p-2 text-lateInk" dir="auto">{j.error ?? ''}</td>
              </tr>))}
          </tbody>
        </table>{!q.items.length && <EmptyState title={t('logs.empty')} testid="jobs-empty" />}</div>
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
        <div className="card overflow-x-auto"><table className="w-full text-sm">
          <thead className="border-b border-line bg-card2 text-mute"><tr>{['at', 'version', 'sha', 'migrations', 'by'].map((k) => <th key={k} className="p-2 text-start">{t(`logs.dp_${k}`)}</th>)}</tr></thead>
          <tbody data-testid="deployments-list">
            {q.items.map((d) => (
              <tr key={d.id} className="border-b border-line align-top" data-testid={`deployment-${d.id}`}>
                <td className="mono p-2 text-xs" dir="ltr">{stamp(d.at)}</td><td className="mono p-2">{d.version}</td><td className="mono p-2 text-xs" dir="ltr">{d.git_sha.slice(0, 10)}</td>
                <td className="mono p-2 text-xs" dir="ltr">{d.migrations.length ? d.migrations.map((m) => <div key={m}>{m}</div>) : '—'}</td><td className="p-2">{d.by}</td>
              </tr>))}
          </tbody>
        </table>{!q.items.length && <EmptyState title={t('logs.empty')} testid="deployments-empty" />}</div>
      )}
      {q.hasNextPage && <div className="text-center"><button className="btn" data-testid="deployments-more" onClick={() => void q.fetchNextPage()}>{t('logs.load_more')}</button></div>}
    </div>
  );
}
