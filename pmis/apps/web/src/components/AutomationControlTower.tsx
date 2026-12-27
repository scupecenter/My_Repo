import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useAutomationTower, useDeleteObservabilityExporter, useEvaluateSlo, useRetryTowerJob, useSaveObservabilityExporterSecret,
  useSaveObservabilitySettings, useTestObservabilityConnection,
  useSaveTowerSettings, useSilentScan, useToggleTowerJob,
} from '@/api/automationTower';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { ObservabilityMobilePanel } from '@/components/mobile/ObservabilityMobilePanel';

/**
 * Automation Control Tower (99962): loops, jobs, connectors, escalation,
 * health and the four rule engines as one section of the existing Automation
 * screen (AutomationCentre), with enable/disable and retry (admin.settings
 * edit, reason required, audited; settings written through the one
 * settings-engine door). Decision 520 guardrail 2: no new settings page;
 * the key is declared in settings_registry. Arabic/English through the
 * automationTower i18n namespace.
 */
export function AutomationControlTower() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const tower = useAutomationTower();
  const save = useSaveTowerSettings();
  const toggle = useToggleTowerJob();
  const retry = useRetryTowerJob();
  const scan = useSilentScan();
  const saveOtel = useSaveObservabilitySettings();
  const evaluateSlo = useEvaluateSlo();
  const testOtel = useTestObservabilityConnection();
  const saveOtelSecret = useSaveObservabilityExporterSecret();
  const deleteOtelExporter = useDeleteObservabilityExporter();
  const [otelSecret, setOtelSecret] = useState('');
  const [otelTest, setOtelTest] = useState('');
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<Record<string, number | boolean>>({});
  const [otelDraft, setOtelDraft] = useState<{ endpoint?: string; exporterEnabled?: boolean; sampleRate?: number;
    allowPrivate?: boolean; authHeader?: string; maxAttempts?: number }>({});
  const ar = i18n.language === 'ar';
  if (!tower.data) {
    return <section className="card p-4" data-testid="page-automation-tower"><QueryFallback queries={[tower]} testid="at-loading" /></section>;
  }
  const d = tower.data;
  const s = d.settings;
  const num = (k: string, v: number) => (typeof draft[k] === 'number' ? (draft[k] as number) : v);
  const bool = (k: string, v: boolean) => (typeof draft[k] === 'boolean' ? (draft[k] as boolean) : v);
  const act = (fn: () => Promise<unknown>) => {
    if (reason.trim().length < 3) { toast(t('automationTower.reason')); return; }
    fn().then(() => toast(t('automationTower.done'))).catch(() => toast(t('automationTower.failed')));
  };
  const fresh = (v: string) => t(`automationTower.${v === 'stale' ? 'stale' : v === 'fresh' ? 'fresh' : v === 'disabled' ? 'off' : 'unknown'}`);
  const when = (v: string | null) => (v ? fmtDateTime(v, i18n.language) : t('automationTower.unknown'));
  const numField = (k: string, label: string, v: number) => (
    <label className="text-sm">{t(`automationTower.${label}`)}
      <input className="input ms-2 w-24" type="number" data-testid={`at-${k}`} value={num(k, v)}
        onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} />
    </label>
  );
  const boolField = (k: string, label: string, v: boolean) => (
    <label className="text-sm">
      <input type="checkbox" data-testid={`at-${k}`} checked={bool(k, v)}
        onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })} /> {t(`automationTower.${label}`)}
    </label>
  );
  return (
    <section className="space-y-4" data-testid="page-automation-tower">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('automationTower.title')}</h2>
        <p className="text-sm text-mute">{t('automationTower.note')}</p>
        <p className="text-sm" data-testid="at-health">
          {t('automationTower.health')}: <strong>{d.health}</strong>
          {' · '}{t('automationTower.open_alerts')}: {d.silent_alerts.open}
          {' · '}{d.summary.jobs_active}/{d.summary.jobs_total} {t('automationTower.jobs')}
          {' · '}{d.summary.rules_effective}/{d.summary.rules_total} {t('automationTower.rules')}
        </p>
        <label className="block text-sm">{t('automationTower.reason')}
          <input className="input ms-2 w-96 max-w-full" data-testid="at-reason" value={reason}
            onChange={(e) => setReason(e.target.value)} />
        </label>
        {d.can_edit && (
          <button className="btn" data-testid="at-scan"
            onClick={() => act(() => scan.mutateAsync({ reason }))}>{t('automationTower.scan')}</button>
        )}
      </header>

      {d.engines.some((e) => e.error) && (
        <div className="card space-y-1 p-4" role="alert" data-testid="at-engines-unavailable">
          <strong>{ar ? 'تنبيه: محرك قواعد غير متاح' : 'Alert: a rule engine is unavailable'}</strong>
          <ul className="text-sm">
            {d.engines.filter((e) => e.error).map((e) => (
              <li key={e.key}>{ar ? e.label_ar : e.label_en}: {e.error}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="card space-y-2 p-4" data-testid="at-engines">
        <h3 className="font-semibold">{t('automationTower.engines')}</h3>
        <ul className="grid gap-2 md:grid-cols-2">
          {d.engines.map((e) => (
            <li key={e.key} className="rounded border p-3 text-sm" data-testid={`at-engine-${e.key}`}>
              <strong>{ar ? e.label_ar : e.label_en}</strong>
              {' · '}{e.setting.enabled ? t('automationTower.on') : t('automationTower.off')}
              {' · '}{t('automationTower.priority')} {e.setting.priority}
              {' · '}{e.effective}/{e.total} {t('automationTower.effective')} {t('automationTower.rules')}
              {e.error ? ` · ${t('automationTower.failed')}` : ''}
              {d.can_edit && (
                <button className="btn ms-2" data-testid={`at-engine-toggle-${e.key}`}
                  onClick={() => act(() => save.mutateAsync({ reason, settings: { engines: { [e.key]: { enabled: !e.setting.enabled } } } }))}>
                  {e.setting.enabled ? t('automationTower.disable') : t('automationTower.enable')}
                </button>
              )}
            </li>
          ))}
        </ul>
        {(d.engine_conflict_policy || d.engine_dispatch_plan) && (
          <div className="space-y-1 text-sm" data-testid="at-engine-conflict-policy">
            <p>
              <strong>{t('automationTower.conflict_policy', { defaultValue: 'Engine priority and conflict policy' })}</strong>
              {d.engine_conflict_policy && (
                <>: {d.engine_conflict_policy.order.map((e) => `${e.engine} (${e.priority}${e.enabled ? '' : `, ${t('automationTower.off')}`})`).join(' → ')}</>
              )}
            </p>
            {d.engine_dispatch_plan && (
              <p data-testid="at-engine-dispatch-plan">
                {t('automationTower.dispatch_order', { defaultValue: 'Dispatch order' })}: {d.engine_dispatch_plan.order.join(' → ') || '—'}
                {d.engine_dispatch_plan.suppressed.length > 0 && (
                  <> · {t('automationTower.suppressed', { defaultValue: 'Suppressed by settings' })}: {d.engine_dispatch_plan.suppressed.join(', ')}</>
                )}
              </p>
            )}
            {d.engine_conflict_policy && d.engine_conflict_policy.suppressed.length > 0 && (
              <p data-testid="at-engine-conflict-suppressed">
                {t('automationTower.conflict_losers', { defaultValue: 'On one conflicting target the first engine wins; suppressed' })}: {d.engine_conflict_policy.audit
                  .filter((a) => a.decision === 'suppressed')
                  .map((a) => `${a.engine} (${a.reason}${a.winnerRefId ? `, winner ${a.winnerRefId}` : ''})`)
                  .join(', ')}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="card space-y-2 p-4" data-testid="at-jobs">
        <h3 className="font-semibold">{t('automationTower.jobs')}</h3>
        <ul className="space-y-1 text-sm">
          {d.jobs.map((j) => (
            <li key={j.code} className="flex flex-wrap items-center gap-2" data-testid={`at-job-${j.code}`}>
              <strong>{ar ? j.label_ar : j.label_en}</strong><span className="text-mute">{j.code} · {j.cadence}</span>
              <span>{j.is_active ? t('automationTower.on') : t('automationTower.off')}</span>
              <span>{t('automationTower.last_heartbeat')}: {when(j.last_heartbeat)} ({fresh(j.heartbeat)})</span>
              <span>{t('automationTower.last_success')}: {when(j.last_success)} ({fresh(j.success)})</span>
              {j.alerts.length > 0 && <span className="text-danger">{t('automationTower.stale')}: {j.alerts.join(', ')}</span>}
              {d.can_edit && (
                <>
                  <button className="btn" data-testid={`at-toggle-${j.code}`}
                    onClick={() => act(() => toggle.mutateAsync({ reason, code: j.code, is_active: !j.is_active }))}>
                    {j.is_active ? t('automationTower.disable') : t('automationTower.enable')}
                  </button>
                  {j.retryable && (
                    <button className="btn" data-testid={`at-retry-${j.code}`}
                      onClick={() => act(() => retry.mutateAsync({ reason, code: j.code }))}>
                      {t('automationTower.retry')}
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="card space-y-2 p-4" data-testid="at-connectors">
        <h3 className="font-semibold">{t('automationTower.connectors')}</h3>
        {d.connectors.length === 0 && <p className="text-sm text-mute">{t('automationTower.empty')}</p>}
        <ul className="space-y-1 text-sm">
          {d.connectors.map((c) => (
            <li key={c.key} data-testid={`at-connector-${c.key}`}>
              <strong>{ar ? c.display_name_ar : c.display_name_en}</strong>
              {' · '}{c.state} · {c.health} · {t('automationTower.last_seen')}: {when(c.last_seen_at)} ({fresh(c.freshness)})
            </li>
          ))}
        </ul>
      </div>

      <div className="card space-y-2 p-4" data-testid="at-slo">
        <h3 className="font-semibold">{t('automationTower.slo')}</h3>
        <p className="text-sm text-mute">{t('automationTower.slo_note')}</p>
        <ObservabilityMobilePanel />
        <p className="text-sm">
          {d.slo.enabled ? t('automationTower.on') : t('automationTower.off')}
          {' · '}{t('automationTower.slo_open')}: {d.slo.open_alerts}
          {d.slo.readiness.problems.length > 0 && <> {' · '}{d.slo.readiness.problems.join(', ')}</>}
        </p>
        {d.slo.slo.length === 0 && <p className="text-sm text-mute">{t('automationTower.empty')}</p>}
        <ul className="space-y-1 text-sm">
          {d.slo.slo.map((x) => (
            <li key={x.key} data-testid={`at-slo-${x.key}`}>
              <strong>{x.key}</strong> · {x.state}
              {' · '}{t('automationTower.slo_target')}: {x.target_percent}%
              {' · '}{t('automationTower.slo_value')}: {x.value ?? t('automationTower.unknown')}
              {' · '}{t('automationTower.slo_burn_fast')}: {x.burn_rate_fast ?? '—'}
              {' · '}{t('automationTower.slo_burn_slow')}: {x.burn_rate_slow ?? '—'}
              {x.last_event ? ` · ${x.last_event}` : ''}
            </li>
          ))}
        </ul>
        {d.can_edit && (
          <div className="flex flex-wrap items-end gap-4">
            <label className="text-sm">
              <input type="checkbox" data-testid="at-otel-exporter-enabled"
                checked={otelDraft.exporterEnabled ?? d.slo.exporter.enabled}
                onChange={(e) => setOtelDraft({ ...otelDraft, exporterEnabled: e.target.checked })} />
              {' '}{t('automationTower.otel_exporter')}
            </label>
            <label className="text-sm">{t('automationTower.otel_endpoint')}
              <input className="input ms-2 w-80 max-w-full" data-testid="at-otel-endpoint" dir="ltr"
                placeholder="https://collector:4318"
                value={otelDraft.endpoint ?? d.slo.exporter.endpoint}
                onChange={(e) => setOtelDraft({ ...otelDraft, endpoint: e.target.value })} />
            </label>
            <label className="text-sm">{t('automationTower.otel_sample_rate')}
              <input className="input ms-2 w-24" type="number" min={0} max={100} data-testid="at-otel-sample-rate"
                value={otelDraft.sampleRate ?? d.slo.sample_rate_percent}
                onChange={(e) => setOtelDraft({ ...otelDraft, sampleRate: Number(e.target.value) })} />
            </label>
            <label className="text-sm">
              <input type="checkbox" data-testid="at-otel-allow-private"
                checked={otelDraft.allowPrivate ?? d.slo.exporter.allow_private_endpoint}
                onChange={(e) => setOtelDraft({ ...otelDraft, allowPrivate: e.target.checked })} />
              {' '}{t('automationTower.otel_allow_private')}
            </label>
            <label className="text-sm">{t('automationTower.otel_auth_header')}
              <input className="input ms-2 w-44" data-testid="at-otel-auth-header" dir="ltr"
                value={otelDraft.authHeader ?? d.slo.exporter.auth_header_name}
                onChange={(e) => setOtelDraft({ ...otelDraft, authHeader: e.target.value })} />
            </label>
            <label className="text-sm">{t('automationTower.otel_max_attempts')}
              <input className="input ms-2 w-20" type="number" min={1} max={10} data-testid="at-otel-max-attempts"
                value={otelDraft.maxAttempts ?? d.slo.exporter.max_attempts}
                onChange={(e) => setOtelDraft({ ...otelDraft, maxAttempts: Number(e.target.value) })} />
            </label>
            <button className="btn" data-testid="at-otel-save"
              onClick={() => act(() => saveOtel.mutateAsync({ reason, settings: {
                sample_rate_percent: otelDraft.sampleRate ?? d.slo.sample_rate_percent,
                exporter: {
                  enabled: otelDraft.exporterEnabled ?? d.slo.exporter.enabled,
                  endpoint: (otelDraft.endpoint ?? d.slo.exporter.endpoint).trim(),
                  allow_private_endpoint: otelDraft.allowPrivate ?? d.slo.exporter.allow_private_endpoint,
                  auth_header_name: (otelDraft.authHeader ?? d.slo.exporter.auth_header_name).trim().toLowerCase(),
                  max_attempts: otelDraft.maxAttempts ?? d.slo.exporter.max_attempts,
                },
              } }).then(() => setOtelDraft({})))}>
              {t('automationTower.save')}
            </button>
            <label className="text-sm">{t('automationTower.otel_secret')}
              <input className="input ms-2 w-64 max-w-full" type="password" autoComplete="new-password"
                data-testid="at-otel-secret" dir="ltr" value={otelSecret}
                placeholder={d.slo.exporter_secret_configured
                  ? t('automationTower.otel_secret_configured') : ''}
                onChange={(e) => setOtelSecret(e.target.value)} />
            </label>
            <button className="btn" data-testid="at-otel-secret-save"
              onClick={() => act(() => saveOtelSecret.mutateAsync({ reason, secret: otelSecret })
                .then(() => setOtelSecret('')))}>
              {t('automationTower.otel_secret_save')}
            </button>
            {d.slo.exporter_secret_configured && (
              <button className="btn" data-testid="at-otel-secret-clear"
                onClick={() => act(() => saveOtelSecret.mutateAsync({ reason, clear: true })
                  .then(() => setOtelSecret('')))}>
                {t('automationTower.otel_secret_clear')}
              </button>
            )}
            <button className="btn" data-testid="at-otel-exporter-delete"
              onClick={() => { if (window.confirm(t('automationTower.otel_exporter_delete_confirm'))) act(() => deleteOtelExporter.mutateAsync({ reason }).then(() => { setOtelDraft({}); setOtelSecret(''); })); }}>
              {t('automationTower.otel_exporter_delete')}
            </button>
            <button className="btn" data-testid="at-otel-test-connection"
              onClick={() => act(() => testOtel.mutateAsync({
                reason,
                endpoint: (otelDraft.endpoint ?? d.slo.exporter.endpoint).trim(),
                allow_private_endpoint: otelDraft.allowPrivate ?? d.slo.exporter.allow_private_endpoint,
                ...(otelSecret ? { secret: otelSecret } : {}),
              }).then((r) => {
                const x = r as { status?: string; detail?: string };
                setOtelTest(`${x.status ?? ''} ${x.detail ?? ''}`.trim());
              }))}>
              {t('automationTower.otel_test_connection')}
            </button>
            {otelTest && <span className="text-sm" data-testid="at-otel-test-result">{otelTest}</span>}
          </div>
        )}
        <p className="text-sm text-mute">{t('automationTower.otel_exporter_note')}</p>
        {d.can_edit && (
          <div className="flex flex-wrap gap-2">
            <button className="btn" data-testid="at-slo-toggle"
              onClick={() => act(() => saveOtel.mutateAsync({ reason, settings: { enabled: !d.slo.enabled } }))}>
              {d.slo.enabled ? t('automationTower.disable') : t('automationTower.enable')}
            </button>
            <button className="btn" data-testid="at-slo-evaluate"
              onClick={() => act(() => evaluateSlo.mutateAsync({ reason }))}>
              {t('automationTower.slo_evaluate')}
            </button>
          </div>
        )}
      </div>

      <div className="card space-y-2 p-4" data-testid="at-escalation">
        <h3 className="font-semibold">{t('automationTower.escalation')}</h3>
        <pre className="overflow-auto text-xs">{JSON.stringify(d.escalation, null, 2)}</pre>
      </div>

      <div className="card space-y-2 p-4" data-testid="at-silent">
        <h3 className="font-semibold">{t('automationTower.silent')}</h3>
        {d.silent_alerts.items.length === 0 && <p className="text-sm text-mute">{t('automationTower.empty')}</p>}
        <ul className="space-y-1 text-sm">
          {d.silent_alerts.items.map((a) => (
            <li key={a.id}>{a.kind} · {a.subject_key} · {a.state} · {when(a.last_seen_at)}</li>
          ))}
        </ul>
      </div>

      {d.can_edit && (
        <div className="card space-y-3 p-4" data-testid="at-settings">
          <h3 className="font-semibold">{t('automationTower.settings')}</h3>
          <div className="flex flex-wrap gap-4">
            {boolField('enabled', 'enable', s.enabled)}
            {boolField('silent_enabled', 'silent_on', s.silent_enabled)}
            {boolField('notify_admins', 'notify', s.notify_admins)}
            {numField('heartbeat_stale_minutes', 'heartbeat_minutes', s.heartbeat_stale_minutes)}
            {numField('success_stale_hours', 'success_hours', s.success_stale_hours)}
            {numField('connector_stale_hours', 'connector_hours', s.connector_stale_hours)}
            {numField('alert_repeat_hours', 'repeat_hours', s.alert_repeat_hours)}
            {numField('scan_interval_minutes', 'scan_minutes', s.scan_interval_minutes)}
          </div>
          <button className="btn" data-testid="at-save"
            onClick={() => act(() => save.mutateAsync({ reason, settings: draft }).then(() => setDraft({})))}>
            {t('automationTower.save')}
          </button>
        </div>
      )}
      <UnsavedGuard scope="settings" dirty={Object.keys(draft).length > 0} needsReason
        label={t('ui.guard_settings')}
        onSave={(guardReason) => save.mutateAsync({ reason: guardReason, settings: draft })
          .then(() => { setDraft({}); return true; }).catch(() => false)} />
    </section>
  );
}
