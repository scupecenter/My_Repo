import { Activity, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEnvSettings, type EnvSetting } from '@/api/envSettings';
import { useHealth } from '@/api/health';
import { useAlerts, useDeployments, useJobRuns, useMailStatus, type JobRun } from '@/api/logs';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { fmtDateTime } from '@/lib/time';

const TONE: Record<string, string> = { ok: 'bg-okSoft text-okText', degraded: 'bg-warnSoft text-warnText', down: 'bg-dangerSoft text-dangerText' };
const toneOf = (v: string): string => (v === 'ok' ? TONE.ok : v === 'down' || v === 'failing' || v === 'broken' ? TONE.down : v === 'unknown' || v === 'disabled' ? 'bg-card2 text-mute' : TONE.degraded);

/**
 * Settings > Data > System health (N-095, part 2). A read-only overview for a System Admin: the answer of the public health door, the mail queue, the last run of
 * every job, the last deployment and the number of open security alerts. It only reads what the log screens already read; nothing is created, changed or sent.
 */
export function SystemHealth() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const health = useHealth(), mail = useMailStatus(), jobs = useJobRuns(), deps = useDeployments(), alerts = useAlerts('open'), env = useEnvSettings();
  if (!health.data) return <QueryFallback queries={[health]} testid="health-loading" />;
  const h = health.data;
  const last = new Map<string, JobRun>();
  for (const j of jobs.items) if (!last.has(j.name)) last.set(j.name, j);
  const dep = deps.items[0];
  const refresh = () => { void health.refetch(); void mail.refetch(); void jobs.refetch(); void deps.refetch(); void alerts.refetch(); void env.refetch(); };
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
        </div>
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

      <div data-testid="health-env">
        <p className="mb-1 text-sm font-semibold">{t('health.env_title')}</p>
        <p className="mb-2 text-xs text-mute">{t('health.env_note')}</p>
        {!env.data ? <p className="text-sm text-mute" data-testid="health-env-loading">{t('health.unavailable')}</p> : (
          <div className="space-y-3">
            {[...new Set(env.data.items.map((i) => i.group))].map((g) => (
              <div key={g} data-testid={`health-env-group-${g}`}>
                <p className="mb-1 text-xs font-semibold text-mute">{t(`health.env_group_${g}`)}</p>
                <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                  {env.data.items.filter((i) => i.group === g).map((i: EnvSetting) => (
                    <li key={i.name} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-2 text-sm" data-testid={`health-env-${i.name}`}>
                      <span className="font-mono text-xs">{i.name}</span>
                      {i.required && <span className="chip bg-card2 text-mute">{t('health.env_required')}</span>}
                      <span className={`chip ms-auto ${i.set ? TONE.ok : 'bg-card2 text-mute'}`} data-testid={`health-env-${i.name}-set`}>{t(i.set ? 'health.env_set' : 'health.env_unset')}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
