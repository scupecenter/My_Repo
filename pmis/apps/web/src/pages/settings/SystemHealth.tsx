import { useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDbSizes, useHealth } from '@/api/health';
import { EMPTY_SYS_FILTER, useAlerts, useDeployments, useJobRuns, useMailStatus, useSystemLog, type JobRun } from '@/api/logs';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { fmtDateTime } from '@/lib/time';

const fmtSize = (b: number): string => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const TONE: Record<string, string> = { ok: 'bg-okSoft text-okText', degraded: 'bg-warnSoft text-warnText', down: 'bg-dangerSoft text-dangerText' };
const toneOf = (v: string): string => (v === 'ok' ? TONE.ok : v === 'down' || v === 'failing' || v === 'broken' ? TONE.down : v === 'unknown' || v === 'disabled' ? 'bg-card2 text-mute' : TONE.degraded);

/**
 * Settings > Data > System health (N-095, part 2). A read-only overview for a System Admin: the answer of the public health door, the mail queue, the last run of
 * every job, the last deployment and the number of open security alerts. It only reads what the log screens already read; nothing is created, changed or sent.
 */
export function SystemHealth() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const health = useHealth(), mail = useMailStatus(), jobs = useJobRuns(), deps = useDeployments(), alerts = useAlerts('open');
  const [today] = useState(() => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10));
  const sizes = useDbSizes(), errors = useSystemLog({ ...EMPTY_SYS_FILTER, level: 'error', from: today, to: today });
  if (!health.data) return <QueryFallback queries={[health]} testid="health-loading" />;
  const h = health.data;
  const last = new Map<string, JobRun>();
  for (const j of jobs.items) if (!last.has(j.name)) last.set(j.name, j);
  const dep = deps.items[0];
  const failedJobs = [...last.values()].filter((j) => j.outcome === 'failed').length;
  const refresh = () => { void health.refetch(); void mail.refetch(); void jobs.refetch(); void deps.refetch(); void alerts.refetch(); void errors.refetch(); void sizes.refetch(); };
  const checks = ['database', 'mail', 'integrity', 'jobs'] as const;
  return (
    <section className="card space-y-4 p-4" data-testid="page-system-health">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-bold"><Activity size={16} aria-hidden />{t('health.title')}</h2>
          <p className="text-sm text-mute">{t('health.note')}</p>
        </div>
        <Tip text={t('health.refresh')}>
          <button type="button" className="btn gap-1" data-testid="health-refresh" aria-label={t('health.refresh')} onClick={refresh}><RefreshCw size={15} aria-hidden />{t('health.refresh')}</button>
        </Tip>
      </div>

      <p className="flex items-center gap-2 text-sm font-semibold">{t('health.status')}<span className={`chip ${toneOf(h.status)}`} data-testid="health-status">{t(`health.s_${h.status}`)}</span></p>
      <ul className="grid gap-2 sm:grid-cols-4" data-testid="health-checks">
        {checks.map((c) => (
          <li key={c} className="rounded-md border border-line p-2 text-sm" data-testid={`health-check-${c}`}>
            <p className="text-xs text-mute">{t(`health.c_${c}`)}</p>
            <span className={`chip ${toneOf(h.checks[c])}`}>{t(`health.v_${h.checks[c]}`)}</span>
          </li>
        ))}
      </ul>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-md bg-card2 p-3 text-sm" data-testid="health-mail">
          <p className="font-semibold">{t('health.mail')}</p>
          {mail.data ? (
            <>
              <p className="mt-1 text-xs text-mute">{t(`health.v_${mail.data.state}`)}</p>
              <p className="mt-1">{t('health.mail_counts', { queued: mail.data.counts.queued ?? 0, retrying: mail.data.counts.retrying ?? 0, dead: mail.data.counts.dead_24h ?? 0 })}</p>
              <p className="text-xs text-mute">{mail.data.last_sent_at ? t('health.mail_last', { when: fmtDateTime(mail.data.last_sent_at, lang) }) : t('health.mail_never')}</p>
            </>
          ) : <p className="text-xs text-mute">{t('health.unavailable')}</p>}
        </div>
        <div className="rounded-md bg-card2 p-3 text-sm" data-testid="health-deploy">
          <p className="font-semibold">{t('health.deploy')}</p>
          {dep ? <p className="mt-1" data-testid="health-version">{t('health.deploy_line', { version: dep.version, when: fmtDateTime(dep.at, lang) })}</p> : <p className="text-xs text-mute">{t('health.unavailable')}</p>}
          <p className="mt-2 font-semibold">{t('health.alerts')}</p>
          <p data-testid="health-alerts">{alerts.isSuccess ? t('health.alerts_open', { count: alerts.items.length }) : t('health.unavailable')}</p>
          <p className="mt-2 font-semibold">{t('health.errors')}</p>
          <p data-testid="health-errors">{errors.isSuccess ? t('health.errors_today', { count: errors.hasNextPage ? '50+' : errors.items.length }) : t('health.unavailable')}</p>
          <p className="text-xs text-mute" data-testid="health-failed-jobs">{t('health.failed_jobs', { count: failedJobs })}</p>
        </div>
      </div>

      <div className="rounded-md bg-card2 p-3 text-sm" data-testid="health-db">
        <p className="font-semibold">{t('health.db')}</p>
        {sizes.data ? (
          <>
            <p className="mt-1" data-testid="health-db-total">{t('health.db_total', { size: fmtSize(sizes.data.database_bytes) })}</p>
            <ul className="mt-2 space-y-1 text-xs" data-testid="health-db-tables">
              {sizes.data.tables.slice(0, 10).map((x) => (
                <li key={x.name} className="flex justify-between gap-2" data-testid={`health-db-table-${x.name}`}><span className="font-mono">{x.name}</span><span>{fmtSize(x.total_bytes)} · {t('health.db_rows', { count: x.approx_rows })}</span></li>
              ))}
            </ul>
          </>
        ) : <p className="text-xs text-mute">{t('health.unavailable')}</p>}
      </div>

      <div>
        <p className="mb-1 text-sm font-semibold">{t('health.jobs')}</p>
        {last.size === 0 ? <p className="text-sm text-mute" data-testid="health-jobs-empty">{t('health.jobs_empty')}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="health-jobs">
              <thead><tr className="text-start text-xs text-mute"><th className="p-1 text-start">{t('health.job')}</th><th className="p-1 text-start">{t('health.outcome')}</th><th className="p-1 text-start">{t('health.started')}</th></tr></thead>
              <tbody>
                {[...last.values()].map((j) => (
                  <tr key={j.name} className="border-t border-line" data-testid={`health-job-${j.name}`}>
                    <td className="p-1 font-mono text-xs">{j.name}</td>
                    <td className="p-1"><span className={`chip ${j.outcome === 'failed' ? TONE.down : j.outcome === 'ok' ? TONE.ok : 'bg-card2 text-mute'}`}>{t(`health.o_${j.outcome}`)}</span></td>
                    <td className="p-1">{fmtDateTime(j.started_at, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
