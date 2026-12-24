import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDurableJobs, useJobRegistry, useLoopActivation, useRequeueDurableDead, useResetDurableCircuit,
  useSaveDurableJobSettings, useSaveJobRegistry, useSetLoopActivation, useTestLoopActivation,
  type DurableJobSettings,
} from '@/api/jobRegistry';
import { useDeployments, useJobRuns } from '@/api/logs';
import { stamp } from '@/components/logs/bits';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import type { JobRun, Deployment } from '@/api/logs';

const TONE = { ok: 'bg-doneBg text-doneInk', failed: 'bg-lateBg text-lateInk', running: 'bg-openBg text-openInk' } as const;
const secs = (a: string, b: string | null) => (b ? `${Math.round((Date.parse(b) - Date.parse(a)) / 1000)} s` : '—');
const secsValue = (a: string, b: string | null) => (b ? Math.round((Date.parse(b) - Date.parse(a)) / 1000) : null);
type JobRegistryItem = NonNullable<ReturnType<typeof useJobRegistry>['data']>['items'][number];
type DurableCircuitItem = NonNullable<ReturnType<typeof useDurableJobs>['data']>['circuits'][number];
type DurableDeadItem = NonNullable<ReturnType<typeof useDurableJobs>['data']>['dead'][number];
const GUARDED_LOOPS = ['sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation'];


/** FR-8 (migration 1097): the scheduler registry — switch a named tick of the scheduler loop on or off (System Admin / admin.settings delegate; everyone else reads).
 * Drawn by StandardTable over the one TableEngine (E14): search, per-column filters, sorting, column prefs and CSV export come from the engine;
 * the switch itself stays an edit cell, so toggling, the reason and the save below behave exactly as before. */
function JobRegistryPanel() {
  const { t, i18n } = useTranslation();
  const q = useJobRegistry();
  const save = useSaveJobRegistry();
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  if (q.isLoading || q.isError || !q.data) return null;
  const data = q.data;
  const label = (r: JobRegistryItem) => (i18n.language.startsWith('ar') ? r.label_ar : r.label_en);
  const stateLabel = (r: JobRegistryItem) => t((off[r.code] ?? r.is_active) ? 'logs.job_registry_on' : 'logs.job_registry_off');
  const dirty = Object.entries(off).filter(([code, v]) => v !== (data.items.find((r) => r.code === code)?.is_active ?? true));
  const cols: StdCol<JobRegistryItem>[] = [
    { id: 'job', label: t('logs.j_name'), w: 260, pinned: true, cell: (r) => label(r), text: (r) => `${label(r)} ${r.code}` },
    { id: 'cadence', label: t('reports.cadence'), w: 160, cell: (r) => <span className="mono text-xs text-mute" dir="ltr">{r.cadence}</span>, text: (r) => r.cadence },
    {
      id: 'state', label: t('logs.a_status'), w: 220, edit: true, value: (r) => off[r.code] ?? r.is_active, text: (r) => stateLabel(r),
      cell: (r) => {
        const on = off[r.code] ?? r.is_active;
        if (GUARDED_LOOPS.includes(r.code)) {
          return <span className="text-xs text-mute" data-testid={`job-registry-guarded-${r.code}`}>{stateLabel(r)} · {t('logs.loop_guarded')}</span>;
        }
        return data.can_edit ? (
          <button className="btn" data-testid={`job-registry-toggle-${r.code}`} onClick={() => setOff((m) => ({ ...m, [r.code]: !on }))}>
            {stateLabel(r)}
          </button>
        ) : <span className="text-xs text-mute">{stateLabel(r)}</span>;
      },
    },
  ];
  return (
    <div className="card space-y-2 p-3" data-testid="job-registry">
      <h2 className="font-semibold">{t('logs.job_registry_title')}</h2>
      <p className="text-xs text-mute">{t('logs.job_registry_sub')}</p>
      <StandardTable screen="log-job-registry" testid="job-registry-table" cols={cols} rows={data.items} rowId={(r) => r.code}
        rowTestId={(r) => `job-registry-${r.code}`} empty={t('logs.empty')} noun="items" exportName="job-registry"
        caption={t('logs.job_registry_title')} columnFilters />
      {data.can_edit && (
        <div className="flex items-center gap-2">
          <input className="input flex-1" data-testid="job-registry-reason" placeholder={t('logs.job_registry_reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn" data-testid="job-registry-save" disabled={!dirty.length || reason.trim().length < 3 || save.isPending}
            onClick={() => void save.mutateAsync({ version: data.version, jobs: dirty.map(([code, is_active]) => ({ code, is_active })), reason: reason.trim() }).then(() => { setOff({}); setReason(''); })}>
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
  const circuitCols: StdCol<DurableCircuitItem>[] = [
    { id: 'job', label: t('logs.j_name'), w: 240, pinned: true, cell: (c) => <span className="mono text-xs" dir="ltr">{c.queue} / {c.kind}</span>, text: (c) => `${c.queue} / ${c.kind}` },
    { id: 'state', label: t('logs.a_status'), w: 180, cell: (c) => t(`logs.durable_circuit_state_${c.state}`), text: (c) => t(`logs.durable_circuit_state_${c.state}`) },
    { id: 'failures', label: t('logs.durable_failures'), w: 170, numeric: true, value: (c) => c.consecutive_failures, cell: (c) => <span className="text-xs text-mute">{t('logs.durable_failures')}: {c.consecutive_failures}</span>, text: (c) => String(c.consecutive_failures) },
    { id: 'error', label: t('logs.j_error'), w: 260, multi: true, cell: (c) => <span className="text-xs text-lateInk" dir="auto">{c.last_error ?? ''}</span>, text: (c) => c.last_error ?? '' },
    {
      id: 'reset', label: t('logs.durable_reset'), w: 160, action: true, edit: true, text: () => '',
      cell: (c) => (
        <button className="btn" disabled={!reasonOk || reset.isPending}
          data-testid={`durable-circuit-reset-${c.queue}-${c.kind}`}
          onClick={() => void reset.mutateAsync({ queue: c.queue, kind: c.kind, reason: reason.trim() })}>
          {t('logs.durable_reset')}
        </button>
      ),
    },
  ];
  const deadCols: StdCol<DurableDeadItem>[] = [
    { id: 'job', label: t('logs.j_name'), w: 240, pinned: true, cell: (d) => <span className="mono text-xs" dir="ltr">{d.queue} / {d.kind}</span>, text: (d) => `${d.queue} / ${d.kind}` },
    { id: 'attempts', label: t('logs.durable_attempts'), w: 170, numeric: true, value: (d) => d.attempts, cell: (d) => <span className="text-xs text-mute">{t('logs.durable_attempts')}: {d.attempts}/{d.max_attempts}</span>, text: (d) => `${d.attempts}/${d.max_attempts}` },
    { id: 'error', label: t('logs.j_error'), w: 260, multi: true, cell: (d) => <span className="text-xs text-lateInk" dir="auto">{d.last_error ?? ''}</span>, text: (d) => d.last_error ?? '' },
    {
      id: 'requeue', label: t('logs.durable_requeue'), w: 160, action: true, edit: true, text: () => '',
      cell: (d) => (
        <button className="btn" disabled={!reasonOk || requeue.isPending}
          data-testid={`durable-dead-requeue-${d.id}`}
          onClick={() => void requeue.mutateAsync({ id: d.id, reason: reason.trim() })}>
          {t('logs.durable_requeue')}
        </button>
      ),
    },
  ];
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
          <StandardTable screen="log-durable-circuits" testid="durable-circuits-table" cols={circuitCols} rows={m.circuits}
            rowId={(c) => `${c.queue}/${c.kind}`} rowTestId={(c) => `durable-circuit-${c.queue}-${c.kind}`}
            empty={t('logs.durable_empty_circuits')} noun="items" exportName="durable-circuits"
            caption={t('logs.durable_circuits')} columnFilters />
        )}
      </div>
      <div>
        <h3 className="text-sm font-semibold">{t('logs.durable_dead')}</h3>
        {m.dead.length === 0 ? <p className="text-xs text-mute">{t('logs.durable_empty_dead')}</p> : (
          <StandardTable screen="log-durable-dead" testid="durable-dead-table" cols={deadCols} rows={m.dead}
            rowId={(d) => d.id} rowTestId={(d) => `durable-dead-${d.id}`}
            empty={t('logs.durable_empty_dead')} noun="items" exportName="durable-dead"
            caption={t('logs.durable_dead')} columnFilters />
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

export function JobRuns() {
  const { t } = useTranslation();
  const q = useJobRuns();
  const cols: StdCol<JobRun>[] = [
    { id: 'name', label: t('logs.j_name'), w: 200, pinned: true, cell: (j) => <span className="mono text-xs" dir="ltr">{j.name}</span>, text: (j) => j.name },
    { id: 'started', label: t('logs.j_started'), w: 170, value: (j) => Date.parse(j.started_at), cell: (j) => <span className="mono text-xs" dir="ltr">{stamp(j.started_at)}</span>, text: (j) => stamp(j.started_at) },
    { id: 'duration', label: t('logs.j_duration'), w: 100, numeric: true, value: (j) => secsValue(j.started_at, j.finished_at), cell: (j) => <span className="mono text-xs">{secs(j.started_at, j.finished_at)}</span>, text: (j) => secs(j.started_at, j.finished_at) },
    { id: 'outcome', label: t('logs.j_outcome'), w: 110, cell: (j) => <span className={`chip ${TONE[j.outcome]}`} data-testid={`job-outcome-${j.id}`}>{t(`logs.j_${j.outcome}`)}</span>, text: (j) => t(`logs.j_${j.outcome}`) },
    { id: 'rows', label: t('logs.j_rows'), w: 80, numeric: true, value: (j) => j.rows, cell: (j) => <span className="mono text-xs">{j.rows ?? '—'}</span>, text: (j) => String(j.rows ?? '') },
    { id: 'error', label: t('logs.j_error'), w: 320, cell: (j) => <span className="text-lateInk" dir="auto">{j.error ?? ''}</span>, text: (j) => j.error ?? '' },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-job-runs" className="space-y-3">
      <PageHeader title={t('nav.logs.job_runs')} subtitle={t('logs.jobs_subtitle')} settings="job_runs" />
      <JobRegistryPanel />
      <DurableJobsPanel />
      <LoopActivationPanel />
      <StandardTable screen="log-job-runs" testid="jobs" cols={cols} rows={q.items} rowId={(j) => String(j.id)} rowTestId={(j) => `job-${j.id}`} loading={q.isLoading}
        empty={t('logs.empty')} noun="items" exportName="job-runs" hasMore={!!q.hasNextPage} onMore={() => void q.fetchNextPage()} columnFilters totals />
    </div>
  );
}

export function Deployments() {
  const { t } = useTranslation();
  const q = useDeployments();
  const cols: StdCol<Deployment>[] = [
    { id: 'at', label: t('logs.dp_at'), w: 170, pinned: true, value: (d) => Date.parse(d.at), cell: (d) => <span className="mono text-xs" dir="ltr">{stamp(d.at)}</span>, text: (d) => stamp(d.at) },
    { id: 'version', label: t('logs.dp_version'), w: 110, cell: (d) => <span className="mono">{d.version}</span>, text: (d) => d.version },
    { id: 'sha', label: t('logs.dp_sha'), w: 120, cell: (d) => <span className="mono text-xs" dir="ltr">{d.git_sha.slice(0, 10)}</span>, text: (d) => d.git_sha.slice(0, 10) },
    { id: 'migrations', label: t('logs.dp_migrations'), w: 220, multi: true, numeric: true, value: (d) => d.migrations.length, cell: (d) => <span className="mono text-xs" dir="ltr">{d.migrations.length ? d.migrations.map((m) => <div key={m}>{m}</div>) : '—'}</span>, text: (d) => d.migrations.join(' ') },
    { id: 'by', label: t('logs.dp_by'), w: 160, cell: (d) => d.by, text: (d) => d.by },
  ];
  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <div data-testid="page-deployments" className="space-y-3">
      <PageHeader title={t('nav.logs.deployments')} subtitle={t('logs.deps_subtitle')} settings="job_runs" />
      <StandardTable screen="log-deployments" testid="deployments" cols={cols} rows={q.items} rowId={(d) => String(d.id)} rowTestId={(d) => `deployment-${d.id}`} loading={q.isLoading}
        empty={t('logs.empty')} noun="items" exportName="deployments" hasMore={!!q.hasNextPage} onMore={() => void q.fetchNextPage()} columnFilters totals />
    </div>
  );
}
