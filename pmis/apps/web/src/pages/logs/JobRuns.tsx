import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useJobRegistry, useLoopActivation, useSaveJobRegistry, useSetLoopActivation, useTestLoopActivation } from '@/api/jobRegistry';
import { useDeployments, useJobRuns } from '@/api/logs';
import { stamp } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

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
                {['sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation'].includes(r.code) ? (
                  <span className="text-xs text-mute" data-testid={`job-registry-guarded-${r.code}`}>{t(on ? 'logs.job_registry_on' : 'logs.job_registry_off')} · {t('logs.loop_guarded')}</span>
                ) : q.data.can_edit ? (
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

/** 99995: safe activation for the four fail-closed loops — prerequisites, a recorded test, then guarded activation. */
function LoopActivationPanel() {
  const { t, i18n } = useTranslation();
  const q = useLoopActivation();
  const test = useTestLoopActivation();
  const set = useSetLoopActivation();
  const [reason, setReason] = useState('');
  if (q.isLoading || q.isError || !q.data) return null;
  const reasonOk = reason.trim().length >= 3;
  return (
    <div className="card space-y-3 p-3" data-testid="loop-activation">
      <h2 className="font-semibold">{t('logs.loop_activation_title')}</h2>
      <p className="text-xs text-mute">{t('logs.loop_activation_sub')}</p>
      {q.data.items.map((r) => (
        <div key={r.code} className="space-y-1 border-b border-line pb-2" data-testid={`loop-activation-${r.code}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{i18n.language.startsWith('ar') ? r.label_ar : r.label_en}</span>
            <span className="chip" data-testid={`loop-activation-state-${r.code}`}>{t(r.is_active ? 'logs.job_registry_on' : 'logs.job_registry_off')}</span>
            <span className="mono text-xs text-mute" dir="ltr">{r.code} · {r.cadence}</span>
          </div>
          <ul className="text-xs">
            {r.checks.map((c) => (
              <li key={c.key} data-testid={`loop-check-${r.code}-${c.key}`}>
                {c.ok ? '✓' : '✗'} {t(`logs.loop_check_${c.key}`, { defaultValue: c.key })}
              </li>
            ))}
          </ul>
          <p className="text-xs text-mute" data-testid={`loop-last-test-${r.code}`}>
            {r.last_test
              ? `${t('logs.loop_last_test')}: ${t(r.last_test.ok ? 'logs.loop_test_ok' : 'logs.loop_test_failed')} · ${stamp(r.last_test.tested_at)}${r.last_test.tested_by_name ? ` · ${r.last_test.tested_by_name}` : ''}`
              : t('logs.loop_no_test')}
          </p>
          {q.data.can_edit && (
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn" data-testid={`loop-test-${r.code}`} disabled={!reasonOk || test.isPending}
                onClick={() => void test.mutateAsync({ code: r.code, reason: reason.trim() })}>
                {t('logs.loop_test')}
              </button>
              {r.is_active ? (
                <button className="btn" data-testid={`loop-deactivate-${r.code}`} disabled={!reasonOk || set.isPending}
                  onClick={() => void set.mutateAsync({ code: r.code, version: q.data.version, is_active: false, reason: reason.trim() }).then(() => setReason(''))}>
                  {t('logs.loop_deactivate')}
                </button>
              ) : (
                <button className="btn" data-testid={`loop-activate-${r.code}`} disabled={!reasonOk || !r.can_activate || set.isPending}
                  onClick={() => void set.mutateAsync({ code: r.code, version: q.data.version, is_active: true, reason: reason.trim() }).then(() => setReason(''))}>
                  {t('logs.loop_activate')}
                </button>
              )}
              {!r.is_active && !r.can_activate && <span className="text-xs text-mute">{t('logs.loop_cannot_activate')}</span>}
            </div>
          )}
        </div>
      ))}
      {q.data.can_edit && (
        <input className="input w-full" data-testid="loop-activation-reason" placeholder={t('logs.job_registry_reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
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
      <LoopActivationPanel />
      {q.isLoading ? <LoadingSkeleton /> : (
        <div className="card overflow-x-auto"><table className="w-full text-sm">
        <caption className="sr-only">{t('logs.jobs_subtitle')}</caption>
          <thead className="border-b border-line bg-card2 text-mute"><tr>{['name', 'started', 'duration', 'outcome', 'rows', 'error'].map((k) => <th key={k} className="p-2 text-start">{t(`logs.j_${k}`)}</th>)}</tr></thead>
          <tbody data-testid="jobs-list">
            {q.items.map((j) => (
              <tr key={j.id} className="border-b border-line" data-testid={`job-${j.id}`}>
                <td className="mono p-2 text-xs" dir="ltr">{j.name}</td><td className="mono p-2 text-xs" dir="ltr">{stamp(j.started_at)}</td><td className="mono p-2 text-xs">{secs(j.started_at, j.finished_at)}</td>
                <td className="p-2"><span className={`chip ${TONE[j.outcome]}`} data-testid={`job-outcome-${j.id}`}>{t(`logs.j_${j.outcome}`)}</span></td>
                <td className="mono p-2 text-xs">{j.rows ?? '—'}</td><td className="p-2 text-lateInk" dir="auto">{j.error ?? ''}</td>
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
        <caption className="sr-only">{t('logs.deps_subtitle')}</caption>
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
