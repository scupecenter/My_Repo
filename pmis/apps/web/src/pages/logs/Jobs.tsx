import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMailStatus } from '@/api/logs';
import { useAdminPushProviders, useAdminWebPush } from '@/api/push';
import { useRunNow, useSchedules, type RunNowCode } from '@/api/schedules';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { JobRegistryPanel } from './JobRuns';

/**
 * AUTO-ACT-SMTP-VAPID-JOBS (contract 0.15.9496): the one Jobs screen. It works out of the existing configuration only: the scheduler state and
 * hours (`jobs.hours`, 0.15.2772), the named ticks (job_registry, FR-8 / 1097), run-now, the mail channel (0055) and the push registrations
 * (0.15.156, 0.15.9496). A failed test mail is one-shot since 9496, so nothing here stays "retrying" on a test. Editing stays on the owning
 * screens; this screen links to them.
 */
const HOUR_KEYS = ['daily', 'storage_purge', 'malware_rescan', 'integrity'] as const;
type HourKey = (typeof HOUR_KEYS)[number];
const isHourKey = (c: string): c is HourKey => (HOUR_KEYS as readonly string[]).includes(c);
const hh = (n: number) => `${String(n).padStart(2, '0')}:00`;

export function Jobs() {
  const { t } = useTranslation();
  const toast = useToast();
  const sched = useSchedules();
  const mail = useMailStatus();
  const push = useAdminWebPush();
  const prov = useAdminPushProviders();
  const run = useRunNow();
  const [runCode, setRunCode] = useState<RunNowCode | null>(null);
  if (sched.isError || mail.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="jobs-error">{errText(sched.error ?? mail.error, t)}</p>;
  if (!sched.data) return <QueryFallback queries={[sched]} testid="jobs-loading" />;
  const s = sched.data;
  const m = mail.data;
  const provRow = (key: string, on: boolean | undefined) => (
    <div className="card p-3" data-testid={`jobs-prov-${key}`}>
      <dt className="text-sm text-mute">{t(`wps.prov_${key}`)}</dt>
      <dd className="text-sm font-semibold">{t(on ? 'wps.prov_on' : 'wps.prov_off')}</dd>
    </div>
  );
  return (
    <div data-testid="page-jobs" className="space-y-3">
      <PageHeader title={t('nav.logs.jobs')} subtitle={t('jobs.subtitle')} />
      {!s.enabled && <p className="card border-warn p-3 text-sm text-lateInk" data-testid="jobs-timers-off">{t('schedules.timers_off')}</p>}

      <section className="card space-y-2 p-4" data-testid="jobs-run">
        <h2 className="font-semibold">{t('jobs.run_title')}</h2>
        <ul className="divide-y divide-line text-sm">
          {s.run_now.map((c) => (
            <li key={c} className="flex items-center justify-between gap-3 py-2">
              <span>{t(`schedules.run_${c}`)}</span>
              <span className="flex items-center gap-3">
                <span className="mono text-xs text-mute" dir="ltr">{isHourKey(c) ? hh(s[c]) : ''}</span>
                <button type="button" className="btn" data-testid={`jobs-run-${c}`} onClick={() => setRunCode(c as RunNowCode)}>{t('schedules.run_button')}</button>
              </span>
            </li>
          ))}
        </ul>
        <Link className="text-sm underline" to="/admin/settings/data/schedules">{t('jobs.hours_link')}</Link>
      </section>

      <JobRegistryPanel />

      <section className="card space-y-2 p-4" data-testid="jobs-mail">
        <h2 className="font-semibold">{t('jobs.mail_title')}</h2>
        {!m ? null : (
          <>
            <p className="text-sm" data-testid={m.enabled ? 'jobs-mail-on' : 'jobs-mail-off'}>{t(m.enabled ? 'jobs.mail_on' : 'jobs.mail_off')}</p>
            <dl className="grid max-w-xl grid-cols-3 gap-2">
              <div className="card p-3" data-testid="jobs-mail-queued"><dt className="text-xs text-mute">{t('jobs.mail_queued')}</dt><dd className="text-lg font-bold">{m.counts.queued ?? 0}</dd></div>
              <div className="card p-3" data-testid="jobs-mail-retrying"><dt className="text-xs text-mute">{t('jobs.mail_retrying')}</dt><dd className="text-lg font-bold">{m.counts.retrying ?? 0}</dd></div>
              <div className="card p-3" data-testid="jobs-mail-dead"><dt className="text-xs text-mute">{t('jobs.mail_dead')}</dt><dd className="text-lg font-bold">{m.counts.dead ?? 0}</dd></div>
            </dl>
            <p className="text-xs text-mute" data-testid="jobs-mail-note">{t('jobs.mail_test_once')}</p>
          </>
        )}
        <Link className="text-sm underline" to="/admin/logs/mail">{t('jobs.mail_link')}</Link>
      </section>

      <section className="card space-y-2 p-4" data-testid="jobs-push">
        <h2 className="font-semibold">{t('jobs.push_title')}</h2>
        {(push.isError || prov.isError) && <p role="alert" className="text-sm text-lateInk" data-testid="jobs-push-error">{errText(push.error ?? prov.error, t)}</p>}
        <dl className="grid max-w-xl gap-2 sm:grid-cols-3">
          {provRow('webpush', push.data?.enabled)}
          {provRow('firebase', prov.data?.firebase.registered)}
          {provRow('supabase', prov.data?.supabase.registered)}
        </dl>
        <Link className="text-sm underline" to="/admin/settings/alerts/push">{t('jobs.push_link')}</Link>
      </section>

      <p className="text-sm"><Link className="underline" to="/admin/logs/job-runs" data-testid="jobs-runs-link">{t('schedules.see_runs')}</Link></p>

      {runCode && (
        <FormDialog open onClose={() => setRunCode(null)} testid="jobs-run-dialog" title={t(`schedules.run_${runCode}`)} busy={run.isPending} error={run.isError ? errText(run.error, t) : null}
          onSubmit={(reason) => run.mutate({ code: runCode, reason }, { onSuccess: () => { toast(t('schedules.started')); setRunCode(null); } })} />
      )}
    </div>
  );
}
