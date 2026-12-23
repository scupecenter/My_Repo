import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';

/**
 * Unified bounce/suppression (03) + connector self-healing (AUTO-01),
 * migration 12702. One panel on the outbound and connections screens:
 * policy settings for every channel, the suppression list with release,
 * manual suppression entry, the sealed feedback secret, self-healing
 * settings, health/circuit/DLQ board and the manual run/replay/reset
 * overrides. Every change carries a reason and is audited server-side.
 */
interface SuppressionRow {
  id: string; channel: string; identity_masked: string; kind: string;
  provider: string; detail: string; active: boolean; hits: number;
  last_at: string; expires_at: string | null;
}
interface Overview {
  suppression_settings: Record<string, unknown>;
  self_healing_settings: Record<string, unknown>;
  counts: Record<string, number>;
  suppressions: SuppressionRow[];
  feedback: { id: string; channel: string; kind: string; identity_masked: string; suppressed: boolean; received_at: string }[];
  health: {
    connectors: { key: string; enabled: boolean; auth_type: string; oauth_expires_at: string | null; last_test_status: string | null }[];
    circuits: { key: string; state: string; consecutive_failures: number; last_error: string | null }[];
    channels: { channel: string; enabled: boolean; queued: number; dead: number; blocked: number }[];
    dlq: { outbound_dead: number; outbound_blocked: number };
  };
}

const CHANNELS = ['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'] as const;
const KINDS = ['hard_bounce', 'complaint', 'dropped', 'invalid_recipient', 'blocked', 'unsubscribed', 'gone', 'soft_bounce', 'manual'] as const;

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

export function SelfHealingPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['self-healing-overview'], retry: false,
    queryFn: () => api.get<Overview>('/settings/integrations/self-healing'),
  });
  const [reason, setReason] = useState('');
  const [sup, setSup] = useState<Record<string, unknown> | null>(null);
  const [heal, setHeal] = useState<Record<string, unknown> | null>(null);
  const [secret, setSecret] = useState('');
  const [manual, setManual] = useState({ channel: 'email', identity: '', kind: 'manual' });

  useEffect(() => {
    if (q.data && !sup) setSup({ ...q.data.suppression_settings });
    if (q.data && !heal) setHeal({ ...q.data.self_healing_settings });
  }, [q.data, sup, heal]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['self-healing-overview'] });
    toast(t('settings.audited'));
  };
  const save = useMutation({
    mutationFn: () => api.put('/settings/integrations/self-healing/settings', {
      body: {
        suppression: sup, self_healing: heal, reason,
        ...(secret ? { feedback_secret: secret } : {}),
      },
    }),
    onSuccess: () => { setSecret(''); setSup(null); setHeal(null); invalidate(); },
  });
  const act = useMutation({
    mutationFn: (a: { path: string; body: Record<string, unknown> }) =>
      api.post(a.path, { body: a.body }),
    onSuccess: invalidate,
  });

  if (!q.data || !sup || !heal) return null;
  const d = q.data;
  const channels = (sup.channels ?? {}) as Record<string, boolean>;
  const kinds = (sup.kinds ?? {}) as Record<string, boolean>;
  const setSupField = (k: string, v: unknown) => setSup({ ...sup, [k]: v });
  const setHealField = (k: string, v: unknown) => setHeal({ ...heal, [k]: v });
  const ready = reason.trim().length >= 3 && !save.isPending && !act.isPending;

  const numberField = (
    label: string, value: number, onChange: (n: number) => void, testid: string,
  ) => (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input className="input w-full" type="number" data-testid={testid} value={value}
        onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );

  return (
    <div className="mt-4 rounded border border-border p-3" data-testid="self-healing-panel">
      <h4 className="font-semibold">{t('selfHealing.title')}</h4>
      <p className="text-sm text-mute">{t('selfHealing.note')}</p>
      <p className="mt-2 text-sm" data-testid="self-healing-counts">
        {t('selfHealing.counts', {
          active: d.counts.active_suppressions ?? 0,
          feedback: d.counts.feedback_24h ?? 0,
          blocked: d.counts.blocked_deliveries ?? 0,
          dead: d.counts.dead_deliveries ?? 0,
        })}
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <SwitchRow label={t('selfHealing.suppression_enabled')} testid="sh-suppression-enabled"
          checked={bool(sup.enabled, true)} onChange={(v) => setSupField('enabled', v)} />
        <SwitchRow label={t('selfHealing.feedback_enabled')} testid="sh-feedback-enabled"
          checked={bool(sup.feedback_enabled, false)} onChange={(v) => setSupField('feedback_enabled', v)} />
        <SwitchRow label={t('selfHealing.notify_admins')} testid="sh-notify"
          checked={bool(sup.notify_admins, true)} onChange={(v) => setSupField('notify_admins', v)} />
        <SwitchRow label={t('selfHealing.exempt_mandatory')} testid="sh-exempt"
          checked={bool(sup.exempt_mandatory, true)} onChange={(v) => setSupField('exempt_mandatory', v)} />
        {numberField(t('selfHealing.soft_threshold'), num(sup.soft_threshold, 3),
          (n) => setSupField('soft_threshold', n), 'sh-soft-threshold')}
        {numberField(t('selfHealing.soft_window_days'), num(sup.soft_window_days, 30),
          (n) => setSupField('soft_window_days', n), 'sh-soft-window')}
        {numberField(t('selfHealing.expiry_days'), num(sup.expiry_days, 0),
          (n) => setSupField('expiry_days', n), 'sh-expiry')}
        {numberField(t('selfHealing.feedback_rate'), num(sup.feedback_rate_per_minute, 120),
          (n) => setSupField('feedback_rate_per_minute', n), 'sh-feedback-rate')}
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-sm">
        {CHANNELS.map((c) => (
          <label key={c} className="flex items-center gap-1">
            <input type="checkbox" data-testid={`sh-channel-${c}`} checked={channels[c] !== false}
              onChange={(e) => setSupField('channels', { ...channels, [c]: e.target.checked })} />
            {c}
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-sm">
        {KINDS.map((k) => (
          <label key={k} className="flex items-center gap-1">
            <input type="checkbox" data-testid={`sh-kind-${k}`} checked={kinds[k] !== false}
              onChange={(e) => setSupField('kinds', { ...kinds, [k]: e.target.checked })} />
            {k}
          </label>
        ))}
      </div>
      <label className="mt-2 block text-sm">
        <span className="mb-1 block font-medium">{t('selfHealing.feedback_secret')}</span>
        <input className="input w-full" type="password" autoComplete="new-password" dir="ltr"
          data-testid="sh-feedback-secret" value={secret} onChange={(e) => setSecret(e.target.value)} />
        <span className="text-xs text-mute">{t('selfHealing.feedback_secret_hint')}</span>
      </label>

      <h5 className="mt-4 font-semibold">{t('selfHealing.healing_title')}</h5>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <SwitchRow label={t('selfHealing.healing_enabled')} testid="sh-healing-enabled"
          checked={bool(heal.enabled, true)} onChange={(v) => setHealField('enabled', v)} />
        <SwitchRow label={t('selfHealing.oauth_auto_refresh')} testid="sh-oauth-auto"
          checked={bool(heal.oauth_auto_refresh, true)} onChange={(v) => setHealField('oauth_auto_refresh', v)} />
        <SwitchRow label={t('selfHealing.adaptive_backoff')} testid="sh-adaptive"
          checked={bool(heal.adaptive_backoff, true)} onChange={(v) => setHealField('adaptive_backoff', v)} />
        <SwitchRow label={t('selfHealing.circuit_probe')} testid="sh-probe"
          checked={bool(heal.circuit_probe, true)} onChange={(v) => setHealField('circuit_probe', v)} />
        <SwitchRow label={t('selfHealing.dlq_auto_replay')} testid="sh-dlq-auto"
          checked={bool(heal.dlq_auto_replay, true)} onChange={(v) => setHealField('dlq_auto_replay', v)} />
        <SwitchRow label={t('selfHealing.health_alert')} testid="sh-health-alert"
          checked={bool(heal.health_alert, true)} onChange={(v) => setHealField('health_alert', v)} />
        {numberField(t('selfHealing.oauth_lead'), num(heal.oauth_lead_minutes, 30),
          (n) => setHealField('oauth_lead_minutes', n), 'sh-oauth-lead')}
        {numberField(t('selfHealing.tick_minutes'), num(heal.tick_minutes, 5),
          (n) => setHealField('tick_minutes', n), 'sh-tick')}
        {numberField(t('selfHealing.backoff_base'), num(heal.backoff_base_seconds, 30),
          (n) => setHealField('backoff_base_seconds', n), 'sh-backoff-base')}
        {numberField(t('selfHealing.backoff_max'), num(heal.backoff_max_seconds, 3600),
          (n) => setHealField('backoff_max_seconds', n), 'sh-backoff-max')}
        {numberField(t('selfHealing.dlq_max'), num(heal.dlq_max_per_tick, 50),
          (n) => setHealField('dlq_max_per_tick', n), 'sh-dlq-max')}
        {numberField(t('selfHealing.health_threshold'), num(heal.health_degraded_threshold, 10),
          (n) => setHealField('health_degraded_threshold', n), 'sh-health-threshold')}
      </div>

      <label className="mt-3 block text-sm">
        <span className="mb-1 block font-medium">{t('selfHealing.reason')}</span>
        <input className="input w-full" data-testid="sh-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" data-testid="sh-save" disabled={!ready}
          onClick={() => save.mutate()}>{t('selfHealing.save')}</button>
        <button type="button" className="btn" data-testid="sh-run" disabled={!ready}
          onClick={() => act.mutate({ path: '/settings/integrations/self-healing/run', body: { reason } })}>
          {t('selfHealing.run_now')}</button>
        <button type="button" className="btn" data-testid="sh-dlq-replay" disabled={!ready}
          onClick={() => act.mutate({ path: '/settings/integrations/self-healing/dlq/replay', body: { limit: 50, reason } })}>
          {t('selfHealing.dlq_replay')}</button>
      </div>

      <h5 className="mt-4 font-semibold">{t('selfHealing.manual_title')}</h5>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('selfHealing.channel')}</span>
          <select className="input w-full" data-testid="sh-manual-channel" value={manual.channel}
            onChange={(e) => setManual({ ...manual, channel: e.target.value })}>
            {CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('selfHealing.identity')}</span>
          <input className="input w-full" dir="ltr" data-testid="sh-manual-identity" value={manual.identity}
            onChange={(e) => setManual({ ...manual, identity: e.target.value })} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('selfHealing.kind')}</span>
          <select className="input w-full" data-testid="sh-manual-kind" value={manual.kind}
            onChange={(e) => setManual({ ...manual, kind: e.target.value })}>
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
      </div>
      <button type="button" className="btn mt-2" data-testid="sh-manual-add"
        disabled={!ready || manual.identity.trim().length < 3}
        onClick={() => act.mutate({
          path: '/settings/integrations/self-healing/suppressions',
          body: { channel: manual.channel, identity: manual.identity, kind: manual.kind, reason },
        })}>{t('selfHealing.manual_add')}</button>

      <h5 className="mt-4 font-semibold">{t('selfHealing.list_title')}</h5>
      <ul className="mt-2 space-y-1 text-sm">
        {d.suppressions.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2" data-testid={`sh-suppression-${s.id}`}>
            <span dir="ltr">{s.channel} · {s.identity_masked} · {s.kind} · ×{s.hits}</span>
            <span className="text-mute">{s.active ? t('selfHealing.active') : t('selfHealing.released')}</span>
            {s.active && (
              <button type="button" className="btn" disabled={!ready}
                onClick={() => act.mutate({
                  path: `/settings/integrations/self-healing/suppressions/${s.id}/release`,
                  body: { reason },
                })}>{t('selfHealing.release')}</button>
            )}
          </li>
        ))}
      </ul>

      <h5 className="mt-4 font-semibold">{t('selfHealing.health_title')}</h5>
      <ul className="mt-2 space-y-1 text-sm">
        {d.health.connectors.map((c) => (
          <li key={c.key} dir="ltr">
            {c.key} · {c.enabled ? 'on' : 'off'} · {c.auth_type}
            {c.oauth_expires_at ? ` · oauth ${c.oauth_expires_at}` : ''}
            {c.last_test_status ? ` · test ${c.last_test_status}` : ''}
          </li>
        ))}
        {d.health.circuits.map((c) => (
          <li key={c.key} className="flex flex-wrap items-center gap-2">
            <span dir="ltr">{c.key} · {c.state} · ×{c.consecutive_failures}</span>
            {c.state !== 'closed' && (
              <button type="button" className="btn" disabled={!ready}
                onClick={() => act.mutate({
                  path: '/settings/integrations/self-healing/circuits/reset',
                  body: { key: c.key, reason },
                })}>{t('selfHealing.circuit_reset')}</button>
            )}
          </li>
        ))}
        {d.health.channels.map((c) => (
          <li key={c.channel} dir="ltr">
            {c.channel} · queued {c.queued} · dead {c.dead} · blocked {c.blocked}
          </li>
        ))}
      </ul>
      {(save.isError || act.isError) && (
        <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error ?? act.error, t)}</p>
      )}
    </div>
  );
}
