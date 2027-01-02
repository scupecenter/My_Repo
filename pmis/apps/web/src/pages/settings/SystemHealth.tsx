import { useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHealth } from '@/api/health';
import { useAlerts, useDeployments, useJobRuns, useMailStatus, type JobRun } from '@/api/logs';
import { QueryFallback } from '@/components/States';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { useHealthCheckSettings, useSaveHealthCheckSettings, useReleaseSigningSettings, useSaveReleaseSigningSettings, type HealthCheckSettings, type ReleaseSigningSettings } from '@/api/settingsCoverage';
import { useExternalMonitorSettings, useHealthCheckSettings, useSaveExternalMonitorSettings, useSaveHealthCheckSettings, useDeleteExternalMonitorProvider, useTestExternalMonitor, type ExternalMonitorSettings, type HealthCheckSettings } from '@/api/settingsCoverage';
import { Tip } from '@/components/Tip';
import { CiGatesPanel } from '@/components/CiGatesPanel';
import { fmtDateTime } from '@/lib/time';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import {
  mobileMonitoringSummary,
  type MobileMonitoringProvider, type MobileMonitoringSummary,
} from '../../../../connectmobile/src/monitoring';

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
    <>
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
      <HealthCheckSettingsSlice />
      <ReleaseSigningSlice />
      <ExternalMonitorSlice />
    </section>
    <CiGatesPanel />
    </>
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
        <label className="block text-sm font-semibold" htmlFor="rs-rotation">{t('health.rs_rotation')} (30–3650)</label>
        <input id="rs-rotation" data-testid="rs-rotation" className="input" type="number" min={30} max={3650} value={row.rotation_days}
          onChange={(e) => set({ rotation_days: Number(e.target.value) })} />
        <label className="block text-sm font-semibold" htmlFor="rs-fingerprint">{t('health.rs_fingerprint')}</label>
        <input id="rs-fingerprint" data-testid="rs-fingerprint" className="input" value={row.public_key_fingerprint ?? ''}
          onChange={(e) => set({ public_key_fingerprint: e.target.value.trim() === '' ? null : e.target.value.trim() })} />
        <label className="block text-sm font-semibold" htmlFor="rs-key-id">{t('health.rs_key')}</label>
        <input id="rs-key-id" data-testid="rs-key-id" className="input" value={row.active_key_id ?? ''}
          onChange={(e) => set({ active_key_id: e.target.value.trim() === '' ? null : e.target.value.trim() })} />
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

const EXT_BOOLS = ['enabled', 'alert_on_recovery', 'include_health_words'] as const;
const EXT_NUMS = [
  ['heartbeat_interval_minutes', 1, 60], ['failure_threshold', 1, 100], ['alert_cooldown_minutes', 1, 10080],
  ['escalation_after_minutes', 5, 10080], ['escalation_repeat_minutes', 15, 10080], ['escalation_max_repeats', 0, 20],
  ['retention_days', 7, 3650], ['timeout_ms', 500, 30000],
] as const;

/** External independent monitoring (ARCH46-21, 12621): sealed URLs, threshold, cooldown, escalation, retention; activation is data-only. */
function ExternalMonitorSlice() {
  const q = useExternalMonitorSettings();
  const save = useSaveExternalMonitorSettings();
  const test = useTestExternalMonitor();
  const deleteProvider = useDeleteExternalMonitorProvider();
  const [providerDraft, setProviderDraft] = useState<Record<string, { enabled: boolean; base_url: string; secret: string; routing_key: string; project_id: string }> | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [draft, setDraft] = useState<ExternalMonitorSettings | null>(null);
  const [urls, setUrls] = useState({ heartbeat_url: '', alert_url: '' });
  const [clearUrls, setClearUrls] = useState({ heartbeat_url: false, alert_url: false });
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null || urls.heartbeat_url !== '' || urls.alert_url !== '', label: t('health.ext_title') });
  if (!q.data) return <div data-testid="ext-monitor"><QueryFallback queries={[q]} testid="ext-monitor-loading" /></div>;
  const summary: MobileMonitoringSummary = mobileMonitoringSummary(q.data);
  const set = (patch: Partial<ExternalMonitorSettings>) => setDraft({ ...row, ...patch });
  const providerNames = ['prometheus', 'grafana', 'datadog', 'sentry', 'pagerduty', 'opsgenie', 'zabbix'] as const;
  const providers = providerDraft ?? Object.fromEntries(providerNames.map((name) => {
    const cur = (row.providers ?? []).find((x) => x.provider === name);
    return [name, { enabled: cur?.enabled ?? false, base_url: cur?.base_url ?? '', secret: '', routing_key: cur?.routing_key ?? '', project_id: cur?.project_id ?? '' }];
  }));
  const setProvider = (name: string, patch: Partial<(typeof providers)[string]>) =>
    setProviderDraft({ ...providers, [name]: { ...providers[name]!, ...patch } });
  const body = () => ({
    providers: providerNames.map((name) => ({ provider: name, ...providers[name]! })),
    enabled: row.enabled, heartbeat_interval_minutes: row.heartbeat_interval_minutes,
    failure_threshold: row.failure_threshold, alert_cooldown_minutes: row.alert_cooldown_minutes,
    escalation_after_minutes: row.escalation_after_minutes, escalation_repeat_minutes: row.escalation_repeat_minutes,
    escalation_max_repeats: row.escalation_max_repeats, retention_days: row.retention_days,
    timeout_ms: row.timeout_ms, alert_on_recovery: row.alert_on_recovery,
    include_health_words: row.include_health_words,
    ...(clearUrls.heartbeat_url ? { heartbeat_url: null } : urls.heartbeat_url ? { heartbeat_url: urls.heartbeat_url } : {}),
    ...(clearUrls.alert_url ? { alert_url: null } : urls.alert_url ? { alert_url: urls.alert_url } : {}),
  });
    <div className="space-y-2 border-t border-line pt-3" data-testid="ext-monitor">
      <h3 className="font-bold">{t('health.ext_title')}</h3>
      <p className="text-sm text-mute">{t('health.ext_note')}</p>
      <p className="text-sm" data-testid="ext-state">{t('health.ext_state', { failures: summary.consecutiveFailures })}</p>
      <p className="text-sm text-mute" data-testid="ext-retry-note">{t('health.ext_retry_note')}</p>
      {summary.deadLetterCount > 0 && (
        <p className="text-sm text-lateInk" role="alert" data-testid="ext-dead-letter">{t('health.ext_dead_letter', { count: summary.deadLetterCount })}</p>
      )}
      {summary.providers.length > 0 && (
        <ul className="space-y-0.5 text-xs text-mute" data-testid="ext-mobile-providers">
          {summary.providers.map((prov: MobileMonitoringProvider) => (
            <li key={prov.provider} dir="ltr">
              {prov.provider} · {prov.enabled ? 'on' : 'off'} · {prov.secretConfigured ? 'secret set' : 'no secret'}
            </li>
          ))}
        </ul>
      {summary.lastDeliveryState && (
        <p className="text-sm text-mute" data-testid="ext-last-delivery">{t(`health.ext_delivery_${summary.lastDeliveryState}`)}</p>
      {EXT_BOOLS.map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid={`ext-${k}`} checked={row[k]} disabled={!row.can_edit}
            onChange={(e) => set({ [k]: e.target.checked } as Partial<ExternalMonitorSettings>)} />{t(`health.ext_${k}`)}
        </label>
      ))}
      {(['heartbeat_url', 'alert_url'] as const).map((k) => (
        <div key={k}>
          <label className="block text-sm font-semibold" htmlFor={`ext-${k}`}>{t(`health.ext_${k}`)}</label>
          <input id={`ext-${k}`} data-testid={`ext-${k}`} className="input" type="password" autoComplete="off"
            placeholder={t('health.ext_url_keep')} value={urls[k]} disabled={!row.can_edit}
            onChange={(e) => setUrls({ ...urls, [k]: e.target.value })} />
          <p className="text-xs text-mute">{t(k === 'heartbeat_url' ? (row.has_heartbeat_url ? 'health.ext_url_set' : 'health.ext_url_unset') : (row.has_alert_url ? 'health.ext_url_set' : 'health.ext_url_unset'))}</p>
          {(k === 'heartbeat_url' ? row.has_heartbeat_url : row.has_alert_url) && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid={`ext-clear-${k}`} checked={clearUrls[k]} disabled={!row.can_edit}
                onChange={(e) => setClearUrls({ ...clearUrls, [k]: e.target.checked })} />{t('health.ext_url_clear')}
            </label>
          )}
        </div>
      {EXT_NUMS.map(([k, lo, hi]) => (
          <label className="block text-sm font-semibold" htmlFor={`ext-${k}`}>{t(`health.ext_${k}`)} ({lo}–{hi})</label>
          <input id={`ext-${k}`} data-testid={`ext-${k}`} className="input" type="number" min={lo} max={hi} value={row[k]} disabled={!row.can_edit}
            onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<ExternalMonitorSettings>)} />
      <div className="space-y-2" data-testid="ext-providers">
        <p className="text-sm font-semibold">{t('health.ext_providers')}</p>
        <p className="text-xs text-mute">{t('health.ext_providers_note')}</p>
        {providerNames.map((name) => (
          <div key={name} className="flex flex-wrap items-center gap-2" data-testid={`ext-provider-${name}`}>
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" data-testid={`ext-provider-${name}-enabled`} checked={providers[name]!.enabled} disabled={!row.can_edit}
                onChange={(e) => setProvider(name, { enabled: e.target.checked })} />{name}
            <input className="input flex-1" data-testid={`ext-provider-${name}-base-url`} placeholder="https://…" value={providers[name]!.base_url} disabled={!row.can_edit}
              onChange={(e) => setProvider(name, { base_url: e.target.value })} />
            <input className="input w-40" type="password" autoComplete="new-password" data-testid={`ext-provider-${name}-secret`}
              placeholder={t((row.providers ?? []).some((x) => x.provider === name && x.secret_configured) ? 'health.ext_provider_secret_set' : 'health.ext_provider_secret')}
              value={providers[name]!.secret} disabled={!row.can_edit}
              onChange={(e) => setProvider(name, { secret: e.target.value })} />
            <input className="input w-32" data-testid={`ext-provider-${name}-routing`} placeholder={t('health.ext_provider_routing')} value={providers[name]!.routing_key} disabled={!row.can_edit}
              onChange={(e) => setProvider(name, { routing_key: e.target.value })} />
            <input className="input w-28" data-testid={`ext-provider-${name}-project`} placeholder={t('health.ext_provider_project')} value={providers[name]!.project_id} disabled={!row.can_edit}
              onChange={(e) => setProvider(name, { project_id: e.target.value })} />
            {row.can_edit && (row.providers ?? []).some((x) => x.provider === name) && (
              <button type="button" className="btn" data-testid={`ext-provider-${name}-delete`} disabled={deleteProvider.isPending || deleteReason.trim().length < 3}
                onClick={() => deleteProvider.mutate({ provider: name, reason: deleteReason.trim() }, {
                  onSuccess: () => { toast(t('health.ext_provider_deleted')); setProviderDraft(null); },
                  onError: (e) => toast(errText(e, t)),
                })}>{t('health.ext_provider_delete')}</button>
            )}
          </div>
        ))}
        {row.can_edit && (
          <input className="input w-full" data-testid="ext-provider-delete-reason" placeholder={t('health.ext_provider_delete_reason')}
            value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
        )}
      {(row.recent ?? []).length > 0 && (
        <div data-testid="ext-recent">
          <p className="text-sm font-semibold">{t('health.ext_recent')}</p>
          <ul className="text-xs text-mute">
            {(row.recent ?? []).slice(0, 5).map((r, i) => (
              <li key={i}>{r.at} — {r.kind} — {r.ok ? 'ok' : 'failed'}{r.status_code ? ` (${r.status_code})` : ''}{r.attempt ? ` — ${t('health.ext_attempt', { attempt: r.attempt })}` : ''}{r.delivery_state ? ` — ${t(`health.ext_delivery_${r.delivery_state}`)}` : ''}</li>
            ))}
          </ul>
      {row.can_edit && (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="ext-save" onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="ext-test" disabled={test.isPending}
            onClick={() => test.mutate(undefined, {
              onSuccess: (r) => {
                const vals = Object.values(r.results);
                if (vals.every((v) => !v.configured)) toast(t('health.ext_test_unconfigured'));
                else if (vals.some((v) => v.configured && !v.ok)) toast(t('health.ext_test_failed'));
                else toast(t('health.ext_test_done'));
              },
              onError: (e) => toast(errText(e, t)),
            })}>{t('health.ext_test')}</button>
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('health.ext_title')} testid="ext-save-dialog"
        onSubmit={(reason) => save.mutate({ ...body(), reason }, { onSuccess: () => { toast(t('health.settings_saved')); setOpen(false); setDraft(null); setUrls({ heartbeat_url: '', alert_url: '' }); setClearUrls({ heartbeat_url: false, alert_url: false }); } })}>
        <p className="text-sm">{t('health.settings_confirm')}</p>
