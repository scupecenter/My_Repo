import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import type { ApiError } from '@/api/client';
import {
  useTrustStatus, useSaveTrustSettings, useRegisterTrustKey, useRevokeTrustKey,
  useCreateOAuthClient, useRevokeDevice, useTestKeyProvider,
} from '@/api/trust';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';

const errText = (e: ApiError | null | undefined) =>
  e ? (e.problem?.errors?.map((x) => `${x.path}: ${x.message}`).join(' ') || e.problem?.detail || e.message) : '';
const PURPOSES = ['report_seal', 'qr_label', 'excel_template', 'vendor_update', 'vendor_license', 'mobile_signing', 'file_encryption', 'context'] as const;

/**
 * Settings > Security > Trust (trust items 4,6,7,20,21): the one admin screen for the conditional
 * trust slices. The admin enters data and activates here only — key rotation policy, the optional
 * HSM/KMS/PKCS11 provider per purpose (with a live test), verifiable credentials for a named
 * external consumer, the OAuth service API and its clients, the key registry with revocation, and
 * mobile device revocation. Private key material never enters this screen or the registry.
 */
export function TrustSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useTrustStatus();
  const save = useSaveTrustSettings();
  const register = useRegisterTrustKey();
  const revoke = useRevokeTrustKey();
  const oauthClient = useCreateOAuthClient();
  const device = useRevokeDevice();
  const test = useTestKeyProvider();
  const [reason, setReason] = useState('');
  const [kid, setKid] = useState('');
  const [purpose, setPurpose] = useState<string>('report_seal');
  const [provider, setProvider] = useState('local');
  const [clientName, setClientName] = useState('');
  const [clientScopes, setClientScopes] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [secret, setSecret] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="trust-loading" />;
  const s = q.data;
  const busy = save.isPending || register.isPending || revoke.isPending || oauthClient.isPending || device.isPending || test.isPending;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); } catch { /* error shown below */ }
  };
  const saveSettings = (patch: Record<string, unknown>) =>
    run(() => save.mutateAsync({ ...patch, reason: reason.trim() }), t('trust.saved'));
  const err = errText((save.error || register.error || revoke.error || oauthClient.error || device.error || test.error) as ApiError | null);
  return (
    <section className="card space-y-4 p-4" data-testid="page-trust-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('trust.title')}</h2>
        <p className="text-sm text-mute">{t('trust.note')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('trust.reason')}
        <input className="input mt-1 w-full font-normal" data-testid="trust-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.rotation')}</legend>
        <p className="text-sm text-mute" data-testid="trust-rotation-summary">
          {t('trust.rotation_summary', { alerts: s.key_rotation.alert_days.join(', '), overlap: s.key_rotation.overlap_days })}
        </p>
        <SwitchRow label={t('trust.freeze_on_expiry')} testid="trust-freeze" checked={s.key_rotation.freeze_new_on_expiry}
          onChange={(on) => void saveSettings({ key_rotation: { ...s.key_rotation, freeze_new_on_expiry: on } })} />
        {s.rotation_alerts.map((a) => (
          <p key={`${a.purpose}/${a.kid}`} className="text-sm text-lateInk" role="alert" data-testid={`trust-alert-${a.purpose}`}>
            {t('trust.key_expiring', { purpose: a.purpose, kid: a.kid, days: a.days_left })}
          </p>
        ))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.provider')}</legend>
        <SwitchRow label={t('trust.provider_imposed')} testid="trust-provider-imposed" checked={s.key_provider.imposed}
          onChange={(on) => void saveSettings({ key_provider: { ...s.key_provider, imposed: on } })} />
        <ul className="space-y-1 text-sm">
          {PURPOSES.map((p) => {
            const c = s.key_provider.by_purpose[p];
            return (
              <li key={p} className="flex flex-wrap items-center gap-2" data-testid={`trust-provider-${p}`}>
                <span className="mono w-36">{p}</span>
                <span className="flex-1">{c ? `${c.provider}${c.key_id ? ` · ${c.key_id}` : ''}` : t('trust.provider_local')}</span>
                {c && c.provider !== 'local' && (
                  <button type="button" className="btn" data-testid={`trust-provider-test-${p}`} disabled={busy}
                    onClick={() => void run(() => test.mutateAsync({ purpose: p }), t('trust.provider_test_ok'))}>{t('trust.test')}</button>
                )}
              </li>
            );
          })}
        </ul>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.vc')}</legend>
        <SwitchRow label={t('trust.vc_enabled')} testid="trust-vc-enabled" checked={s.verifiable_credential.external_consumer_enabled}
          onChange={(on) => void saveSettings({ verifiable_credential: { ...s.verifiable_credential, external_consumer_enabled: on } })} />
        <p className="text-sm text-mute" data-testid="trust-vc-did">{s.verifiable_credential.issuer_did || t('trust.vc_no_did')}</p>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.oauth')}</legend>
        <SwitchRow label={t('trust.oauth_enabled')} testid="trust-oauth-enabled" checked={s.oauth_service.enabled}
          onChange={(on) => void saveSettings({ oauth_service: { ...s.oauth_service, enabled: on } })} />
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.oauth_client_name')}
            <input className="input mt-1 font-normal" data-testid="trust-oauth-name" value={clientName} onChange={(e) => setClientName(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('trust.oauth_scopes')}
            <input className="input mt-1 font-normal" data-testid="trust-oauth-scopes" value={clientScopes} onChange={(e) => setClientScopes(e.target.value)} /></label>
          <button type="button" className="btn btn-primary" data-testid="trust-oauth-create" disabled={busy || !s.oauth_service.enabled || !clientName.trim() || !clientScopes.trim()}
            onClick={() => void run(async () => {
              const r = (await oauthClient.mutateAsync({ name: clientName.trim(), scopes: clientScopes.split(/[,\s]+/).filter(Boolean) })) as { client_secret?: string };
              setSecret(r.client_secret ?? ''); setClientName(''); setClientScopes('');
            }, t('trust.oauth_created'))}>{t('trust.oauth_create')}</button>
        </div>
        {secret && <p className="mono break-all text-sm" data-testid="trust-oauth-secret">{secret}</p>}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.keys')}</legend>
        <ul className="space-y-1 text-sm">
          {s.keys.map((k) => (
            <li key={`${k.purpose}/${k.kid}`} className="flex flex-wrap items-center gap-2" data-testid={`trust-key-${k.purpose}-${k.kid}`}>
              <span className="mono">{k.purpose}/{k.kid}</span><span>{k.status}</span>
              {(k.status === 'active' || k.status === 'verify_only') && (
                <button type="button" className="btn" data-testid={`trust-key-revoke-${k.purpose}-${k.kid}`} disabled={busy || reason.trim().length < 3}
                  onClick={() => void run(() => revoke.mutateAsync({ purpose: k.purpose, kid: k.kid, reason: reason.trim(), compromised: false, verify_days: s.key_rotation.overlap_days }), t('trust.key_revoked'))}>
                  {t('trust.revoke')}</button>
              )}
            </li>
          ))}
          {s.keys.length === 0 && <li className="text-mute" data-testid="trust-keys-empty">{t('trust.keys_empty')}</li>}
        </ul>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.purpose')}
            <select className="input mt-1 font-normal" data-testid="trust-key-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
              {PURPOSES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select></label>
          <label className="text-sm font-semibold">{t('trust.kid')}
            <input className="input mt-1 font-normal" data-testid="trust-key-kid" value={kid} onChange={(e) => setKid(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('trust.provider_kind')}
            <select className="input mt-1 font-normal" data-testid="trust-key-provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {['local', 'hsm', 'kms', 'pkcs11'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select></label>
          <button type="button" className="btn btn-primary" data-testid="trust-key-register" disabled={busy || !kid.trim()}
            onClick={() => void run(async () => { await register.mutateAsync({ purpose, kid: kid.trim(), provider, expires_at: null }); setKid(''); }, t('trust.key_registered'))}>
            {t('trust.register')}</button>
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.devices')}</legend>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.device_id')}
            <input className="input mt-1 font-normal" data-testid="trust-device-id" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="trust-device-revoke" disabled={busy || !deviceId.trim() || reason.trim().length < 3}
            onClick={() => void run(async () => { await device.mutateAsync({ device_id: deviceId.trim(), reason: reason.trim() }); setDeviceId(''); }, t('trust.device_revoked'))}>
            {t('trust.revoke')}</button>
        </div>
      </fieldset>
      {err && <p className="text-sm text-lateInk" role="alert" data-testid="trust-error">{err}</p>}
    </section>
  );
}
