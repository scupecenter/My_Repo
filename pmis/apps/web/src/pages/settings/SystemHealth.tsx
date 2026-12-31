import { useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHealth } from '@/api/health';
import { useAlerts, useDeployments, useJobRuns, useMailStatus, type JobRun } from '@/api/logs';
import { QueryFallback } from '@/components/States';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { useHealthCheckSettings, useSaveHealthCheckSettings, useReleaseSigningSettings, useSaveReleaseSigningSettings, type HealthCheckSettings, type ReleaseSigningSettings } from '@/api/settingsCoverage';
import { Tip } from '@/components/Tip';
import { fmtDateTime } from '@/lib/time';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { useGovernanceDispatch, useOpsHealth, usePartitionMaintain, useReplication } from '@/api/systemHealthOps';

const TONE: Record<string, string> = { ok: 'bg-okSoft text-okText', degraded: 'bg-warnSoft text-warnText', down: 'bg-dangerSoft text-dangerText' };
const toneOf = (v: string): string => (v === 'ok' ? TONE.ok : v === 'down' || v === 'failing' || v === 'broken' ? TONE.down : v === 'unknown' || v === 'disabled' ? 'bg-card2 text-mute' : TONE.degraded);

/**
 * Settings > Data > System health (N-095, part 2). An overview for a System Admin: the answer of the public health door, the mail queue, the last run of
 * every job, the last deployment and the number of open security alerts, plus the health-check settings slice (9373): switches, thresholds and cadences,
 * admin chooses only, reason + audit. Defaults equal the former constants.
 */
export function SystemHealth() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const health = useHealth(), mail = useMailStatus(), jobs = useJobRuns(), deps = useDeployments(), alerts = useAlerts('open');
  if (!health.data) return <QueryFallback queries={[health]} testid="health-loading" />;
  const h = health.data;
  const last = new Map<string, JobRun>();
  for (const j of jobs.items) if (!last.has(j.name)) last.set(j.name, j);
  const dep = deps.items[0];
  const refresh = () => { void health.refetch(); void mail.refetch(); void jobs.refetch(); void deps.refetch(); void alerts.refetch(); };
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
              <caption className="sr-only">{t('health.title')}</caption>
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
      <OpsCards />
      <HealthCheckSettingsSlice />
      <ReleaseSigningSlice />
    </section>
  );
}

const HEALTH_BOOLS = ['check_storage', 'check_migrations', 'check_pdf', 'check_mail', 'check_integrity', 'check_jobs', 'integrity_unknown_degraded'] as const;
const HEALTH_NUMS = [
  ['storage_timeout_ms', 100, 30000], ['jobs_failed_window_hours', 1, 168], ['jobs_failed_threshold', 1, 1000],
  ['alert_cadence_minutes', 1, 60], ['backup_check_hours', 1, 72], ['purge_interval_hours', 1, 168],
] as const;

/** Health-check settings (9373): every switch, threshold and cadence, admin chooses only. */
function HealthCheckSettingsSlice() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useHealthCheckSettings();
  const save = useSaveHealthCheckSettings();
  const [draft, setDraft] = useState<HealthCheckSettings | null>(null);
  const [open, setOpen] = useState(false);
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null, label: t('health.settings_title') });
  if (!q.data) return <div data-testid="health-settings"><QueryFallback queries={[q]} testid="health-settings-loading" /></div>;
  const row = draft ?? q.data;
  const set = (patch: Partial<HealthCheckSettings>) => setDraft({ ...row, ...patch });
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="health-settings">
      <h3 className="font-bold">{t('health.settings_title')}</h3>
      <p className="text-sm text-mute">{t('health.settings_note')}</p>
      {HEALTH_BOOLS.map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid={`hc-${k}`} checked={row[k]} disabled={!row.can_edit}
            onChange={(e) => set({ [k]: e.target.checked } as Partial<HealthCheckSettings>)} />{t(`health.${k}`)}
        </label>
      ))}
      {HEALTH_NUMS.map(([k, lo, hi]) => (
        <div key={k}>
          <label className="block text-sm font-semibold" htmlFor={`hc-${k}`}>{t(`health.${k}`)} ({lo}–{hi})</label>
          <input id={`hc-${k}`} data-testid={`hc-${k}`} className="input" type="number" min={lo} max={hi} value={row[k]} disabled={!row.can_edit}
            onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<HealthCheckSettings>)} />
        </div>
      ))}
      {row.can_edit && <button type="button" className="btn btn-accent" data-testid="hc-save" onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('health.settings_title')} testid="hc-save-dialog"
        busy={save.isPending} error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) => save.mutate({ ...row, reason }, { onSuccess: () => { toast(t('health.settings_saved')); setOpen(false); setDraft(null); } })}>
        <p className="text-sm">{t('health.settings_confirm')}</p>
      </FormDialog>
    </div>
  );
}

/** ARC-21: release-signing public state. REPLACE is a temporary unsigned draft
 * until the first production release, conditional on complete signing, vault
 * custody and tests (decisions 804/808); private material is never entered here. */
function ReleaseSigningSlice() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useReleaseSigningSettings();
  const save = useSaveReleaseSigningSettings();
  const [draft, setDraft] = useState<ReleaseSigningSettings | null>(null);
  const [open, setOpen] = useState(false);
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null, label: t('health.rs_title') });
  if (!q.data) return <div data-testid="release-signing"><QueryFallback queries={[q]} testid="release-signing-loading" /></div>;
  const row = draft ?? q.data;
  const set = (patch: Partial<ReleaseSigningSettings>) => setDraft({ ...row, ...patch });
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="release-signing">
      <h3 className="font-bold">{t('health.rs_title')}</h3>
      <p className="text-sm text-mute">{t('health.rs_note')}</p>
      <p className="text-sm" data-testid="rs-verdict">{t('health.rs_mode')}: {t(`health.rs_${row.mode}`)} · {t('health.rs_embedded')}: {row.embedded_public_key} · {t('health.rs_bundle')}: {row.trust_bundle_version} · {t('health.rs_key')}: {row.active_key_id ?? '—'}</p>
      <div>
        <label className="block text-sm font-semibold" htmlFor="rs-mode">{t('health.rs_mode')}</label>
        <select id="rs-mode" data-testid="rs-mode" className="input" value={row.mode}
          onChange={(e) => set({ mode: e.target.value as ReleaseSigningSettings['mode'] })}>
          <option value="unsigned_draft">{t('health.rs_unsigned_draft')}</option>
          <option value="signed">{t('health.rs_signed')}</option>
        </select>
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="rs-rotation">{t('health.rs_rotation')} (30–3650)</label>
        <input id="rs-rotation" data-testid="rs-rotation" className="input" type="number" min={30} max={3650} value={row.rotation_days}
          onChange={(e) => set({ rotation_days: Number(e.target.value) })} />
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="rs-fingerprint">{t('health.rs_fingerprint')}</label>
        <input id="rs-fingerprint" data-testid="rs-fingerprint" className="input" value={row.public_key_fingerprint ?? ''}
          onChange={(e) => set({ public_key_fingerprint: e.target.value.trim() === '' ? null : e.target.value.trim() })} />
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="rs-key-id">{t('health.rs_key')}</label>
        <input id="rs-key-id" data-testid="rs-key-id" className="input" value={row.active_key_id ?? ''}
          onChange={(e) => set({ active_key_id: e.target.value.trim() === '' ? null : e.target.value.trim() })} />
      </div>
      <p className="text-xs text-mute">{row.generation} · {row.rotation} · {row.signing}</p>
      <p className="text-xs text-mute">{row.trust_bundle} · {row.verification}</p>
      <button type="button" className="btn btn-accent" data-testid="rs-save" onClick={() => setOpen(true)}>{t('common.save')}</button>
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('health.rs_title')} testid="rs-save-dialog"
        busy={save.isPending} error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) => save.mutate({ mode: row.mode, key_custody: 'offline_vault', rotation_days: row.rotation_days, public_key_fingerprint: row.public_key_fingerprint, embedded_public_key: row.embedded_public_key, trust_bundle_version: row.trust_bundle_version, active_key_id: row.active_key_id, reason }, { onSuccess: () => { toast(t('health.rs_saved')); setOpen(false); setDraft(null); } })}>
        <p className="text-sm">{t('health.rs_confirm')}</p>
      </FormDialog>
    </div>
  );
}

/** CORE-13: Processes, Queues and Standby cards plus the two maintenance
 * actions and links to the SIEM and Privacy pages. A stopped worker shows
 * stale here and raises the admin notice from the API watch. */
function OpsCards() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const toast = useToast();
  const q = useOpsHealth();
  const repl = useReplication();
  const dispatch = useGovernanceDispatch();
  const partition = usePartitionMaintain();
  if (!q.data) return <div data-testid="ops-cards"><QueryFallback queries={[q]} testid="ops-loading" /></div>;
  const workers = q.data.workers.items ?? [];
  const queues = q.data.queues.queues ?? [];
  const standby = repl.data?.standby ?? q.data.standby;
  const replication = repl.data?.replication ?? q.data.replication;
  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="ops-cards">
      <h3 className="font-bold">{t('health.ops_title')}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-md bg-card2 p-3 text-sm" data-testid="ops-processes">
          <p className="font-semibold">{t('health.ops_processes')}</p>
          <p data-testid="ops-worker-alive">
            <span className={`chip ${q.data.workers.worker_alive ? TONE.ok : TONE.down}`}>
              {q.data.workers.worker_alive ? t('health.ops_worker_alive') : t('health.ops_worker_stale')}
            </span>
          </p>
          {workers.map((w) => (
            <p key={`${w.host}-${w.role}-${w.pid}`} className="mt-1 text-xs" data-testid={`ops-worker-${w.role}`}>
              {w.host} · {w.role} · {w.pid} · {fmtDateTime(w.last_seen, lang)}
              {w.stale ? ` · ${t('health.ops_stale')}` : ''}
            </p>
          ))}
        </div>
        <div className="rounded-md bg-card2 p-3 text-sm" data-testid="ops-queues">
          <p className="font-semibold">{t('health.ops_queues')}</p>
          {queues.map((row) => (
            <p key={row.table} className="mt-1 text-xs">{row.table}: {row.rows}</p>
          ))}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="ops-governance-dispatch"
              disabled={dispatch.isPending}
              onClick={() => dispatch.mutate(undefined, {
                onError: (e) => toast(e.problem.detail ?? e.problem.code),
                onSuccess: () => toast(t('health.ops_dispatched')),
              })}>{t('health.ops_dispatch')}</button>
            <button type="button" className="btn" data-testid="ops-partition-maintain"
              disabled={partition.isPending}
              onClick={() => partition.mutate(undefined, {
                onError: (e) => toast(e.problem.detail ?? e.problem.code),
                onSuccess: () => toast(t('health.ops_partition_done')),
              })}>{t('health.ops_partition')}</button>
          </div>
        </div>
        <div className="rounded-md bg-card2 p-3 text-sm" data-testid="ops-standby">
          <p className="font-semibold">{t('health.ops_standby')}</p>
          <p className="mt-1 text-xs">{standby.enabled ? t('health.ops_standby_on') : t('health.ops_standby_off')}
            {' · '}{t('health.ops_max_lag', { seconds: standby.max_lag_seconds })}</p>
          {Object.entries(replication).slice(0, 6).map(([k, v]) => (
            <p key={k} className="mt-1 text-xs">{k}: {typeof v === 'object' ? JSON.stringify(v) : String(v)}</p>
          ))}
        </div>
      </div>
      <div className="rounded-md bg-card2 p-3 text-sm" data-testid="ops-cache-bus">
        <p className="font-semibold">{t('health.ops_cache_bus')}</p>
        <p className="mt-1 text-xs">
          <span className={`chip ${q.data.cache_bus?.listening ? TONE.ok : TONE.down}`}>
            {q.data.cache_bus?.listening ? t('health.ops_cache_listening') : t('health.ops_cache_polling')}
          </span>
          {' · '}{t('health.ops_cache_events', { count: q.data.cache_bus?.events ?? 0 })}
          {q.data.cache_bus?.last_group ? ` · ${q.data.cache_bus.last_group}` : ''}
        </p>
      </div>
      <p className="flex flex-wrap gap-3 text-sm">
        <a className="underline" data-testid="ops-link-siem" href="/admin/settings/security/siem-export">{t('health.ops_siem')}</a>
        <a className="underline" data-testid="ops-link-privacy" href="/admin/settings/privacy">{t('health.ops_privacy')}</a>
      </p>
    </div>
  );
}
