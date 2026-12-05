import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMyJobs } from '@/api/jobs';

const STATUS_TONE: Record<string, string> = {
  queued: 'bg-waitBg text-waitInk', running: 'bg-waitBg text-waitInk', done: 'bg-doneBg text-doneInk', failed: 'bg-lateBg text-lateInk', cancelled: 'bg-bg text-mute', expired: 'bg-bg text-mute',
};
const KINDS = ['zip_export', 'audit_export', 'security_export', 'master_export', 'media_export', 'import_submit', 'import_decide', 'master_import_apply', 'job_run', 'log_integrity', 'data_reset'];

/**
 * Jobs (U-06): the background jobs in one list with one status set. Your own exports, imports and Master import runs; with the log-read right the check
 * "everyone and the logs" adds all people's jobs, scheduled job runs, log integrity runs and data reset requests.
 */
export function MyJobs() {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const [kind, setKind] = useState('');
  const q = useMyJobs(all ? 'all' : 'mine', kind || undefined);
  const fmt = (v: string | null) => (v ? new Date(v).toLocaleString(i18n.language) : '');
  const kindLabel = (k: string) => (KINDS.includes(k) ? t(`jobs.kind_${k}`) : k);
  return (
    <section className="space-y-4" data-testid="page-my-jobs">
      <div>
        <h2 className="text-lg font-bold">{t('jobs.title')}</h2>
        <p className="text-mute">{t('jobs.note')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="jobs-all" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('jobs.all')}</label>
        <label className="flex items-center gap-2 text-sm">{t('jobs.kind')}
          <select className="input" data-testid="jobs-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t('jobs.any_kind')}</option>
            {KINDS.map((k) => <option key={k} value={k}>{t(`jobs.kind_${k}`)}</option>)}
          </select>
        </label>
      </div>
      {q.isLoading && <p className="text-mute" role="status">{t('common.loading')}</p>}
      {q.isError && <p className="text-lateInk" role="alert">{t('jobs.load_failed')}</p>}
      {q.data && q.data.length === 0 && <p className="text-mute" data-testid="jobs-empty">{t('jobs.empty')}</p>}
      {q.data && q.data.length > 0 && (
        <table className="w-full text-sm" data-testid="jobs-table">
          <thead><tr className="text-start text-mute"><th className="p-2 text-start">{t('jobs.col_kind')}</th><th className="p-2 text-start">{t('jobs.col_status')}</th><th className="p-2 text-start">{t('jobs.col_started')}</th><th className="p-2 text-start">{t('jobs.col_finished')}</th><th className="p-2 text-start">{t('jobs.col_note')}</th></tr></thead>
          <tbody>
            {q.data.map((j) => (
              <tr key={`${j.kind}-${j.id}`} className="border-t border-line" data-testid={`job-${j.kind}`}>
                <td className="p-2">{kindLabel(j.kind)}{j.label ? <span className="mono text-mute"> {j.label}</span> : null}</td>
                <td className="p-2"><span className={`rounded px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[j.status] ?? ''}`}>{t(`jobs.status_${j.status}`)}</span>{j.status === 'running' ? <span className="text-mute"> {Math.round(j.progress * 100)}%</span> : null}</td>
                <td className="p-2">{fmt(j.created_at)}</td>
                <td className="p-2">{fmt(j.finished_at)}</td>
                <td className="p-2 text-mute">{j.error ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
