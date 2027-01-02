import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDurableJobs, useJobRegistry, useLoopActivation, useRequeueDurableDead, useResetDurableCircuit,
  useSaveDurableJobSettings, useSaveJobRegistry, useSetLoopActivation, useTestLoopActivation,
  type DurableJobSettings,
} from '@/api/jobRegistry';
import { useJobMonitor, useSaveJobMonitorControls } from '@/api/jobRegistry';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';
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


const DURABLE_NUMBERS = [
  'concurrency', 'poll_ms', 'lease_seconds', 'retention_days',
  'default_max_attempts', 'backoff_base_seconds', 'backoff_cap_seconds',
] as const;
const CIRCUIT_NUMBERS = ['failure_threshold', 'open_seconds', 'half_open_probes', 'success_threshold'] as const;

/** Durable job engine (99981/99982): live counts, circuits, dead letter and the full settings, from Logs > Job runs. Admin only in the database door; everyone else sees no panel. */
function DurableJobsPanel() {
  const { t } = useTranslation();
  const q = useDurableJobs();
  const save = useSaveDurableJobSettings();
  const requeue = useRequeueDurableDead();
  const reset = useResetDurableCircuit();
  const [draft, setDraft] = useState<Omit<DurableJobSettings, 'version'> | null>(null);
  const [reason, setReason] = useState('');
  if (q.isLoading || q.isError || !q.data) return null;
  const m = q.data;
  const cfg = draft ?? {
    enabled: m.settings.enabled, concurrency: m.settings.concurrency, poll_ms: m.settings.poll_ms,
    lease_seconds: m.settings.lease_seconds, retention_days: m.settings.retention_days,
    default_max_attempts: m.settings.default_max_attempts,
    backoff_base_seconds: m.settings.backoff_base_seconds,
    backoff_cap_seconds: m.settings.backoff_cap_seconds, circuit: { ...m.settings.circuit },
  };
  const setNum = (k: (typeof DURABLE_NUMBERS)[number], v: string) =>
    setDraft({ ...cfg, [k]: Number(v) || 0 });
  const setCircuitNum = (k: (typeof CIRCUIT_NUMBERS)[number], v: string) =>
    setDraft({ ...cfg, circuit: { ...cfg.circuit, [k]: Number(v) || 0 } });
  const reasonOk = reason.trim().length >= 3;
  return (
    <div className="card space-y-3 p-3" data-testid="durable-jobs">
      <div>
        <h2 className="font-semibold">{t('logs.durable_title')}</h2>
        <p className="text-xs text-mute">{t('logs.durable_sub')}</p>
        <p className="text-xs" data-testid="durable-loop-state">
          {t(m.loop_on && m.settings.enabled ? 'logs.durable_loop_on' : 'logs.durable_loop_off')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2" data-testid="durable-stats">
        {m.stats.map((s) => (
          <span key={`${s.queue}-${s.status}`} className="chip bg-openBg text-openInk" dir="ltr">
            {s.queue} · {t(`logs.durable_stat_${s.status}`)} · {s.count}
          </span>
        ))}
      </div>
      <div>
        <h3 className="text-sm font-semibold">{t('logs.durable_circuits')}</h3>
        {m.circuits.length === 0 ? <p className="text-xs text-mute">{t('logs.durable_empty_circuits')}</p> : (
          <table className="w-full text-sm" aria-label={t('logs.durable_circuits')}><tbody>
            {m.circuits.map((c) => (
              <tr key={`${c.queue}/${c.kind}`} className="border-b border-line" data-testid={`durable-circuit-${c.queue}-${c.kind}`}>
                <td className="mono p-1 text-xs" dir="ltr">{c.queue} / {c.kind}</td>
                <td className="p-1">{t(`logs.durable_circuit_state_${c.state}`)}</td>
                <td className="p-1 text-xs text-mute">{t('logs.durable_failures')}: {c.consecutive_failures}</td>
                <td className="p-1 text-xs text-lateInk" dir="auto">{c.last_error ?? ''}</td>
                <td className="p-1">
                  <button className="btn" disabled={!reasonOk || reset.isPending}
                    data-testid={`durable-circuit-reset-${c.queue}-${c.kind}`}
                    onClick={() => void reset.mutateAsync({ queue: c.queue, kind: c.kind, reason: reason.trim() })}>
                    {t('logs.durable_reset')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody></table>
        )}
      </div>
      <div>
        <h3 className="text-sm font-semibold">{t('logs.durable_dead')}</h3>
        {m.dead.length === 0 ? <p className="text-xs text-mute">{t('logs.durable_empty_dead')}</p> : (
          <table className="w-full text-sm" aria-label={t('logs.durable_dead')}><tbody>
            {m.dead.map((d) => (
              <tr key={d.id} className="border-b border-line" data-testid={`durable-dead-${d.id}`}>
                <td className="mono p-1 text-xs" dir="ltr">{d.queue} / {d.kind}</td>
                <td className="p-1 text-xs text-mute">{t('logs.durable_attempts')}: {d.attempts}/{d.max_attempts}</td>
                <td className="p-1 text-xs text-lateInk" dir="auto">{d.last_error ?? ''}</td>
                <td className="p-1">
                  <button className="btn" disabled={!reasonOk || requeue.isPending}
                    data-testid={`durable-dead-requeue-${d.id}`}
                    onClick={() => void requeue.mutateAsync({ id: d.id, reason: reason.trim() })}>
                    {t('logs.durable_requeue')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody></table>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('logs.durable_settings')}</h3>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="durable-enabled" checked={cfg.enabled}
              onChange={(e) => setDraft({ ...cfg, enabled: e.target.checked })} />
            {t('logs.durable_enabled')}
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="durable-circuit-enabled" checked={cfg.circuit.enabled}
              onChange={(e) => setDraft({ ...cfg, circuit: { ...cfg.circuit, enabled: e.target.checked } })} />
            {t('logs.durable_circuit_enabled')}
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="durable-circuit-alert" checked={cfg.circuit.alert}
              onChange={(e) => setDraft({ ...cfg, circuit: { ...cfg.circuit, alert: e.target.checked } })} />
            {t('logs.durable_circuit_alert')}
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          {DURABLE_NUMBERS.map((k) => (
            <label key={k} className="space-y-1">
              <span className="text-xs text-mute">{t(`logs.durable_${k}`)}</span>
              <input className="input w-full" type="number" dir="ltr" data-testid={`durable-${k}`}
                value={cfg[k]} onChange={(e) => setNum(k, e.target.value)} />
            </label>
          ))}
          {CIRCUIT_NUMBERS.map((k) => (
            <label key={k} className="space-y-1">
              <span className="text-xs text-mute">{t(`logs.durable_${k}`)}</span>
              <input className="input w-full" type="number" dir="ltr" data-testid={`durable-circuit-${k}`}
                value={cfg.circuit[k]} onChange={(e) => setCircuitNum(k, e.target.value)} />
            </label>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input className="input flex-1" data-testid="durable-reason" placeholder={t('logs.job_registry_reason')}
            value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn" data-testid="durable-settings-save" disabled={!draft || !reasonOk || save.isPending}
            onClick={() => void save.mutateAsync({ settings: cfg, reason: reason.trim(), version: m.version })
              .then(() => { setDraft(null); setReason(''); })}>
            {t('logs.durable_save')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 99984: safe activation for the four fail-closed loops — prerequisites, a recorded test, then guarded activation. */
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

/** Point 26: job monitor — outcomes, running now, loops, operator controls. */
function JobMonitorPanel() {
  const { t } = useTranslation();
  const q = useJobMonitor();
  const save = useSaveJobMonitorControls();
  const toast = useToast();
  const [draft, setDraft] = useState<Record<string, string | boolean>>({});
  const [reason, setReason] = useState('');
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  if (q.isLoading || !q.data) return <p className="text-sm text-mute">{t('logs.job_monitor_loading')}</p>;
  const d = q.data;
  const c = d.controls;
  const num = (k: 'concurrency' | 'retry_base_minutes' | 'retry_max_attempts' | 'retention_days') =>
    String(draft[k] ?? c[k]);
  const field = (k: 'concurrency' | 'retry_base_minutes' | 'retry_max_attempts' | 'retention_days', label: string) => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid={`job-monitor-${k}`}
        value={num(k)} onChange={(e) => setDraft((m) => ({ ...m, [k]: e.target.value }))} />
    </label>
  );
  return (
    <div className="card space-y-2 p-3" data-testid="job-monitor">
      <h2 className="font-semibold">{t('logs.job_monitor_title')}</h2>
      <p className="text-xs text-mute">{t('logs.job_monitor_sub')}</p>
      <p className="text-sm" data-testid="job-monitor-counts">
        {t('logs.job_monitor_counts', d.counts_24h)}
      </p>
      <p className="text-sm" data-testid="job-monitor-summary">
        {t('logs.job_monitor_summary', { health: d.summary.health, total: d.summary.total,
          dead: d.summary.deadLetters })}
      </p>
      {d.circuits.filter((c) => c.state !== 'closed').map((c) => (
        <p key={c.code} className="text-sm text-lateInk" data-testid={`job-monitor-circuit-${c.code}`}>
          {t('logs.job_monitor_circuit', { code: c.code, state: c.state })}
        </p>
      ))}
      {d.running_now.length === 0
        ? <p className="text-sm text-mute">{t('logs.job_monitor_running_none')}</p>
        : <ul className="text-sm">{d.running_now.map((r) => (
            <li key={`${r.name}-${r.started_at}`} className="mono text-xs" dir="ltr">{r.name} · {stamp(r.started_at)}</li>))}</ul>}
      <h3 className="text-sm font-semibold">{t('logs.job_monitor_loops')}</h3>
      <ul className="space-y-1 text-sm">
        {d.loops.map((l) => (
          <li key={l.code} data-testid={`job-monitor-loop-${l.code}`} className="flex flex-wrap gap-2">
            <span className="mono text-xs" dir="ltr">{l.code}</span>
            <span>{t(l.is_active ? 'logs.job_registry_on' : 'logs.job_registry_off')}</span>
            <span className="text-mute">{l.last_outcome ?? '—'} · {l.failures_7d}</span>
          </li>
        ))}
      </ul>
      <h3 className="text-sm font-semibold">{t('logs.job_monitor_controls')}</h3>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="job-monitor-automation"
          checked={Boolean(draft.automation_enabled ?? c.automation_enabled)}
          onChange={(e) => setDraft((m) => ({ ...m, automation_enabled: e.target.checked }))} />
        {t('logs.job_monitor_automation')}
      </label>
      <div className="grid max-w-xl grid-cols-2 gap-2">
        {field('concurrency', 'logs.job_monitor_concurrency')}
        {field('retry_base_minutes', 'logs.job_monitor_retry_base')}
        {field('retry_max_attempts', 'logs.job_monitor_retry_max')}
        {field('retention_days', 'logs.job_monitor_retention')}
      </div>
      <div className="flex items-center gap-2">
        <input className="input flex-1" data-testid="job-monitor-reason" aria-label={t('logs.job_monitor_reason')}
          value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn" data-testid="job-monitor-save" disabled={reason.trim().length < 3 || save.isPending}
          onClick={() => save.mutate({
            automation_enabled: Boolean(draft.automation_enabled ?? c.automation_enabled),
            concurrency: Number(num('concurrency')),
            retry_base_minutes: Number(num('retry_base_minutes')),
            retry_max_attempts: Number(num('retry_max_attempts')),
            retention_days: Number(num('retention_days')),
            version: c.version, reason: reason.trim(),
          }, { onSuccess: () => { setDraft({}); setReason(''); toast(t('logs.job_monitor_saved')); },
               onError: (err) => toast(errText(err, t)) })}>
          {t('logs.job_monitor_save')}
        </button>
      </div>
    </div>
  );
}

export function JobRuns() {
  const { t } = useTranslation();
  const q = useJobRuns();
  const cols: StdCol<JobRun>[] = [
    { id: 'name', label: t('logs.j_name'), w: 200, pinned: true, cell: (j) => <span className="mono text-xs" dir="ltr">{j.name}</span>, text: (j) => j.name },
    { id: 'started', label: t('logs.j_started'), w: 170, cell: (j) => <span className="mono text-xs" dir="ltr">{stamp(j.started_at)}</span>, text: (j) => stamp(j.started_at) },
    { id: 'duration', label: t('logs.j_duration'), w: 100, cell: (j) => <span className="mono text-xs">{secs(j.started_at, j.finished_at)}</span>, text: (j) => secs(j.started_at, j.finished_at) },
    { id: 'outcome', label: t('logs.j_outcome'), w: 110, cell: (j) => <span className={`chip ${TONE[j.outcome]}`} data-testid={`job-outcome-${j.id}`}>{t(`logs.j_${j.outcome}`)}</span>, text: (j) => t(`logs.j_${j.outcome}`) },
    { id: 'rows', label: t('logs.j_rows'), w: 80, cell: (j) => <span className="mono text-xs">{j.rows ?? '—'}</span>, text: (j) => String(j.rows ?? '') },
    { id: 'error', label: t('logs.j_error'), w: 320, cell: (j) => <span className="text-lateInk" dir="auto">{j.error ?? ''}</span>, text: (j) => j.error ?? '' },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-job-runs" className="space-y-3">
      <PageHeader title={t('nav.logs.job_runs')} subtitle={t('logs.jobs_subtitle')} settings="job_runs" />
      <JobMonitorPanel />
      <JobRegistryPanel />
      <DurableJobsPanel />
      <LoopActivationPanel />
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
      <PageHeader title={t('nav.logs.deployments')} subtitle={t('logs.deps_subtitle')} settings="job_runs" />
      <StandardTable screen="log-deployments" testid="deployments" cols={cols} rows={q.items} rowId={(d) => String(d.id)} rowTestId={(d) => `deployment-${d.id}`} loading={q.isLoading}
        empty={t('logs.empty')} noun="items" exportName="deployments" hasMore={!!q.hasNextPage} onMore={() => void q.fetchNextPage()} />
    </div>
  );
}
