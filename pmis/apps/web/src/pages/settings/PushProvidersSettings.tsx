import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDeletePushProvider, usePushDeliveryLog, usePushProviders, useSavePushProvider,
  useSyncPushProviders, useTestPushProvider, type PushProviderState,
} from '@/api/push';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Settings > Alerts > Push providers (packages 23/60): FCM/APNs keys are sealed
 * in Connect Mobile settings; Expo and OneSignal are configured here, OFF by
 * default. Save OFF, run Test Connection on the exact saved configuration
 * (fingerprint gate), then enable. Secrets are write-only and never shown.
 */
function ProviderCard({ provider, state }: { provider: 'expo' | 'onesignal'; state?: PushProviderState }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSavePushProvider();
  const test = useTestPushProvider();
  const del = useDeletePushProvider();
  const sync = useSyncPushProviders();
  const [appId, setAppId] = useState('');
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [mapping, setMapping] = useState('');
  const [policy, setPolicy] = useState('newest_wins');
  const [reason, setReason] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [seeded, setSeeded] = useState(false);
  if (!seeded && state) {
    setSeeded(true);
    setAppId(state.app_id);
    setEnabled(state.enabled);
    setPolicy(state.conflict_policy || 'newest_wins');
    setMapping(Object.entries(state.field_mapping ?? {}).map(([k, v]) => `${k}=${v}`).join(', '));
  }
  const parseMapping = (): Record<string, string> => Object.fromEntries(
    mapping.split(',').map((s) => s.trim()).filter(Boolean)
      .map((s) => s.split('=').map((x) => x.trim())).filter((kv) => kv.length === 2 && kv[0] && kv[1]),
  );
  const busy = save.isPending || test.isPending || del.isPending || sync.isPending;
  const needReason = reason.trim().length < 3;
  return (
    <fieldset className="card max-w-xl space-y-2 p-4" data-testid={`pps-${provider}`}>
      <legend className="px-1 text-sm font-semibold">{t(`pps.${provider}`)}</legend>
      <p className="text-xs text-mute">{state?.enabled ? t('pps.on') : t('pps.off')}</p>
      {provider === 'onesignal' && (
        <label className="block text-sm">{t('pps.app_id')}
          <input className="input mt-1 w-full" dir="ltr" data-testid={`pps-${provider}-app-id`}
            value={appId} maxLength={200} autoComplete="off" onChange={(e) => setAppId(e.target.value)} />
        </label>
      )}
      <label className="block text-sm">{t('pps.secret')}
        <input className="input mt-1 w-full" dir="ltr" type="password" data-testid={`pps-${provider}-secret`}
          value={secret} maxLength={4096} autoComplete="new-password" onChange={(e) => setSecret(e.target.value)} />
        <span className="text-xs text-mute">{state?.has_secret ? t('pps.secret_set') : t('pps.secret_hint')}</span>
      </label>
      {state?.has_secret && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid={`pps-${provider}-clear-secret`} checked={clearSecret}
            onChange={(e) => setClearSecret(e.target.checked)} />
          {t('pps.clear_secret')}
        </label>
      )}
      <label className="block text-sm">{t('pps.mapping')}
        <input className="input mt-1 w-full" dir="ltr" data-testid={`pps-${provider}-mapping`}
          value={mapping} maxLength={500} placeholder="type=kind, url=link" onChange={(e) => setMapping(e.target.value)} />
      </label>
      <label className="block text-sm">{t('pps.conflict')}
        <select className="input mt-1 w-full" data-testid={`pps-${provider}-policy`}
          value={policy} onChange={(e) => setPolicy(e.target.value)}>
          <option value="newest_wins">{t('pps.policy_newest')}</option>
          <option value="keep_first">{t('pps.policy_keep')}</option>
          <option value="reject">{t('pps.policy_reject')}</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid={`pps-${provider}-enabled`} checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)} />
        {t('pps.enabled')}
      </label>
      <label className="block text-sm">{t('pps.reason')}
        <input className="input mt-1 w-full" data-testid={`pps-${provider}-reason`}
          value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn" data-testid={`pps-${provider}-save`} disabled={busy || needReason}
          onClick={() => save.mutate(
            { provider, enabled, app_id: appId.trim(), field_mapping: parseMapping(),
              conflict_policy: policy, reason: reason.trim(),
              ...(secret.trim() ? { secret: secret.trim() } : clearSecret ? { clear_secret: true } : {}) },
            { onSuccess: () => { setSecret(''); setClearSecret(false); toast(t('pps.saved')); },
              onError: (err) => toast(errText(err, t)) })}>{t('pps.save')}</button>
        <button className="btn" data-testid={`pps-${provider}-test`} disabled={busy || needReason}
          onClick={() => test.mutate({ provider, reason: reason.trim() },
            { onSuccess: (r) => toast(r.ok ? t('pps.test_ok') : t('pps.test_fail')),
              onError: (err) => toast(errText(err, t)) })}>{t('pps.test')}</button>
        <button className="btn" data-testid={`pps-${provider}-sync`} disabled={busy || needReason}
          onClick={() => sync.mutate({ provider, reason: reason.trim() },
            { onSuccess: () => toast(t('pps.synced')),
              onError: (err) => toast(errText(err, t)) })}>{t('pps.sync')}</button>
        <button className="btn" data-testid={`pps-${provider}-delete`} disabled={busy || needReason}
          onClick={() => del.mutate({ provider, reason: reason.trim() },
            { onSuccess: () => { setSecret(''); setClearSecret(false); setEnabled(false); setAppId(''); setMapping(''); setPolicy('newest_wins'); toast(t('pps.deleted')); },
              onError: (err) => toast(errText(err, t)) })}>{t('pps.delete')}</button>
      </div>
    </fieldset>
  );
}

function DeliveryLog() {
  const { t, i18n } = useTranslation();
  const [provider, setProvider] = useState('web');
  const log = usePushDeliveryLog(provider);
  return (
    <fieldset className="card max-w-xl space-y-2 p-4" data-testid="pps-delivery-log">
      <legend className="px-1 text-sm font-semibold">{t('pps.log_title')}</legend>
      <label className="block text-sm">{t('pps.log_provider')}
        <select className="input mt-1 w-full" data-testid="pps-log-provider" value={provider}
          onChange={(e) => setProvider(e.target.value)}>
          {['web', 'expo', 'onesignal', 'apns', 'fcm'].map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <ul className="space-y-1 text-sm">
        {(log.data?.items ?? []).map((row) => (
          <li key={row.id} data-testid={`pps-log-${row.id}`}>
            {new Date(row.created_at).toLocaleString(i18n.language)} · {row.provider} · {row.outcome} · {row.reason}
          </li>
        ))}
      </ul>
      {(log.data?.items ?? []).length === 0 && <p className="text-sm text-mute">{t('pps.log_empty')}</p>}
    </fieldset>
  );
}

export function PushProvidersSettings() {
  const { t } = useTranslation();
  const q = usePushProviders();
  return (
    <div className="space-y-4" data-testid="settings-push-providers">
      <div><h2 className="font-bold">{t('pps.title')}</h2><p className="text-sm text-mute">{t('pps.note')}</p></div>
      <ProviderCard provider="expo" state={q.data?.expo} />
      <ProviderCard provider="onesignal" state={q.data?.onesignal} />
      <DeliveryLog />
    </div>
  );
}
