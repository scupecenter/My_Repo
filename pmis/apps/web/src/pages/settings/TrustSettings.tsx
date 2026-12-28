import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { apiErrorText as errText, type ApiError } from '@/api/client';
import {
  useTrustStatus, useSaveTrustSettings, useRegisterTrustKey, useRevokeTrustKey,
  useCreateOAuthClient, useIssueVc, useRotateTrustKey, useRevokeDevice, useRevokeOAuthClient, useTestKeyProvider, useTestOAuth, useTestVc, useWipeTrustSecret, useSetupSealVault, useUnlockSealVault, useLockSealVault, useRewrapTrustSecrets,
} from '@/api/trust';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';

const PURPOSES = ['report_seal', 'qr_label', 'excel_template', 'vendor_update', 'vendor_license', 'mobile_signing', 'file_encryption', 'context'] as const;
// Only purposes with a real message-signing consumer can carry an imposed
// external provider (item 11); the rest stay registry/rotation purposes.
const SIGNING_PURPOSES = ['report_seal', 'qr_label', 'excel_template'] as const;
// ARC-06: seal_unlock carries the KMS wrap/unwrap key for the seal vault;
// it is configured here like a signing purpose but never signs.
const PROVIDER_PURPOSES = [...SIGNING_PURPOSES, 'seal_unlock'] as const;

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
  const rotate = useRotateTrustKey();
  const oauthClient = useCreateOAuthClient();
  const oauthRevoke = useRevokeOAuthClient();
  const device = useRevokeDevice();
  const test = useTestKeyProvider();
  const wipe = useWipeTrustSecret();
  const issueVc = useIssueVc();
  const testVc = useTestVc();
  const testOAuth = useTestOAuth();
  const sealSetup = useSetupSealVault();
  const sealUnlock = useUnlockSealVault();
  const sealLock = useLockSealVault();
  const rewrap = useRewrapTrustSecrets();
  const [sealPassphrase, setSealPassphrase] = useState('');
  const [sealUnlockMode, setSealUnlockMode] = useState<'host_key' | 'kms' | 'passphrase'>('host_key');
  const [providerDraft, setProviderDraft] = useState<Record<string, { provider: string; key_id: string; endpoint: string; key_version: string }>>({});
  const [providerSecret, setProviderSecret] = useState('');
  const [did, setDid] = useState('');
  const [statusPath, setStatusPath] = useState('');
  const [vcKey, setVcKey] = useState('');
  const [vcFamily, setVcFamily] = useState('');
  const [vcRef, setVcRef] = useState('');
  const [vcCode, setVcCode] = useState('');
  const [qrPayload, setQrPayload] = useState('');
  const [reason, setReason] = useState('');
  const [kid, setKid] = useState('');
  const [purpose, setPurpose] = useState<string>('report_seal');
  const [provider, setProvider] = useState('local');
  const [clientName, setClientName] = useState('');
  const [clientScopes, setClientScopes] = useState('');
  const [revokeClientId, setRevokeClientId] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [secret, setSecret] = useState('');
  const [excelKey, setExcelKey] = useState('');
  const [vendorPem, setVendorPem] = useState('');
  const [licensePem, setLicensePem] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="trust-loading" />;
  const s = q.data;
  const busy = save.isPending || register.isPending || revoke.isPending || rotate.isPending || oauthClient.isPending || oauthRevoke.isPending || device.isPending || test.isPending || wipe.isPending || issueVc.isPending || testVc.isPending || testOAuth.isPending || sealSetup.isPending || sealUnlock.isPending || sealLock.isPending;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); } catch { /* error shown below */ }
  };
  const saveSettings = (patch: Record<string, unknown>) =>
    run(() => save.mutateAsync({ ...patch, reason: reason.trim() }), t('trust.saved'));
  const err = errText((save.error || register.error || revoke.error || rotate.error || oauthClient.error || oauthRevoke.error || device.error || test.error || wipe.error || issueVc.error || testVc.error || testOAuth.error || sealSetup.error || sealUnlock.error || sealLock.error) as ApiError | null);
  return (
    <section className="card space-y-4 p-4" data-testid="page-trust-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('trust.title')}</h2>
        <p className="text-sm text-mute">{t('trust.note')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('trust.reason')}
        <input className="input mt-1 w-full font-normal" data-testid="trust-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>

      <fieldset className="space-y-2" data-testid="trust-seal-vault">
        <legend className="font-semibold">{t('trust.seal_title')}</legend>
        <p className="text-sm text-mute">{t('trust.seal_note')}</p>
        <p className="text-sm" data-testid="trust-seal-state">
          {s.seal_vault?.configured
            ? t(s.seal_vault.unlocked ? 'trust.seal_unlocked' : 'trust.seal_locked',
                { fingerprint: s.seal_vault.fingerprint ?? '' })
            : t('trust.seal_not_configured')}
        </p>
        {s.seal_vault?.locked_warning && (
          <p className="text-sm text-lateInk" role="alert" data-testid="trust-seal-locked-warning">{s.seal_vault.locked_warning}</p>)}
        {s.seal_vault?.configured && (
          <label className="block text-sm">{t('trust.seal_unlock_mode', { defaultValue: 'Unlock mode' })}
            <select className="input mt-1 w-full" data-testid="trust-seal-unlock-mode"
              value={s.seal_vault.unlock_mode ?? 'host_key'} disabled={busy || reason.trim().length < 3}
              onChange={(e) => void saveSettings({ seal_unlock_mode: e.target.value })}>
              <option value="host_key">{t('trust.seal_mode_host_key', { defaultValue: 'Automatic (host key)' })}</option>
              <option value="kms">{t('trust.seal_mode_kms', { defaultValue: 'KMS / HSM provider' })}</option>
              <option value="passphrase">{t('trust.seal_mode_passphrase', { defaultValue: 'Passphrase (manual; automation stops after a restart)' })}</option>
            </select></label>)}
        {!s.seal_vault?.configured && (
          <label className="block text-sm">{t('trust.seal_unlock_mode', { defaultValue: 'Unlock mode' })}
            <select className="input mt-1 w-full" data-testid="trust-seal-unlock-mode"
              value={sealUnlockMode} onChange={(e) => setSealUnlockMode(e.target.value as typeof sealUnlockMode)}>
              <option value="host_key">{t('trust.seal_mode_host_key', { defaultValue: 'Automatic (host key)' })}</option>
              <option value="kms">{t('trust.seal_mode_kms', { defaultValue: 'KMS / HSM provider' })}</option>
              <option value="passphrase">{t('trust.seal_mode_passphrase', { defaultValue: 'Passphrase (manual; automation stops after a restart)' })}</option>
            </select></label>)}
        <label className="block text-sm">{t('trust.seal_passphrase')}
          <input type="password" className="input mt-1 w-full" data-testid="trust-seal-passphrase"
            value={sealPassphrase} autoComplete="new-password"
            onChange={(e) => setSealPassphrase(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          {!s.seal_vault?.configured && (
            <button type="button" className="btn btn-accent" data-testid="trust-seal-setup"
              disabled={sealPassphrase.length < 12 || reason.trim().length < 3}
              onClick={() => void run(() => sealSetup.mutateAsync({ passphrase: sealPassphrase, reason: reason.trim(), unlock_mode: sealUnlockMode }), t('trust.seal_saved'))}>
              {t('trust.seal_setup')}</button>)}
          {s.seal_vault?.configured && !s.seal_vault.unlocked && (
            <button type="button" className="btn btn-accent" data-testid="trust-seal-unlock"
              disabled={!sealPassphrase}
              onClick={() => void run(() => sealUnlock.mutateAsync({ passphrase: sealPassphrase }), t('trust.seal_saved'))}>
              {t('trust.seal_unlock')}</button>)}
          {s.seal_vault?.unlocked && (
            <button type="button" className="btn" data-testid="trust-seal-lock"
              onClick={() => void run(() => sealLock.mutateAsync({}), t('trust.seal_saved'))}>
              {t('trust.seal_lock')}</button>)}
        </div>
      </fieldset>
      <fieldset className="space-y-2" data-testid="trust-kek-provider">
        <legend className="font-semibold">{t('trust.kek_title', { defaultValue: 'Envelope KEK provider (ARC-06)' })}</legend>
        <p className="text-sm text-mute">{t('trust.kek_note', { defaultValue: 'Each secret has its own random DEK; the KEK wraps only the DEK and stays outside the database (0400 file, Docker secret, systemd credential, or Vault transit).' })}</p>
        <p className="text-sm" data-testid="trust-kek-status">
          {s.kek_status
            ? `${s.kek_status.provider} · ${s.kek_status.key_id} · v${s.kek_status.kek_version} · ${s.kek_status.present ? t('trust.kek_present', { defaultValue: 'present' }) : t('trust.kek_missing', { defaultValue: 'missing' })} · ${s.kek_status.detail}`
            : t('trust.kek_missing', { defaultValue: 'missing' })}
        </p>
        <div className="grid gap-2 md:grid-cols-3">
          <label className="text-sm">{t('trust.kek_provider', { defaultValue: 'Provider' })}
            <select className="input mt-1 w-full" data-testid="trust-kek-provider-select"
              value={s.kek_provider?.provider ?? 'local-file'} disabled={busy || reason.trim().length < 3}
              onChange={(e) => void saveSettings({ kek_provider: { ...s.kek_provider, provider: e.target.value } })}>
              <option value="local-file">local-file (0400)</option>
              <option value="docker-secret">docker-secret (/run/secrets)</option>
              <option value="systemd-credential">systemd-credential (LoadCredential)</option>
              <option value="vault-transit">vault-transit (OpenBao/HashiCorp)</option>
            </select></label>
          <label className="text-sm">{t('trust.kek_path', { defaultValue: 'KEK file path / secret name' })}
            <input className="input mt-1 w-full" data-testid="trust-kek-path" defaultValue={s.kek_provider?.path ?? ''}
              onBlur={(e) => { if (e.target.value && e.target.value !== s.kek_provider?.path) void saveSettings({ kek_provider: { ...s.kek_provider, path: e.target.value, name: e.target.value.split('/').pop() } }); }} /></label>
          <label className="text-sm">{t('trust.kek_version', { defaultValue: 'KEK version' })}
            <input className="input mt-1 w-full" type="number" min={1} data-testid="trust-kek-version" defaultValue={s.kek_provider?.kek_version ?? 1}
              onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v !== s.kek_provider?.kek_version) void saveSettings({ kek_provider: { ...s.kek_provider, kek_version: v } }); }} /></label>
        </div>
        {s.secret_envelopes && (
          <ul className="space-y-1 text-sm" data-testid="trust-secret-envelopes">
            {Object.entries(s.secret_envelopes).map(([kind, meta]) => (
              <li key={kind}>{kind}: {meta ? `${meta.provider} · ${meta.key_id ?? '—'} · v${meta.kek_version ?? '—'}` : '—'}</li>
            ))}
          </ul>
        )}
        <button type="button" className="btn" data-testid="trust-kek-rewrap"
          disabled={busy || rewrap.isPending || reason.trim().length < 3}
          onClick={() => void run(() => rewrap.mutateAsync({ reason: reason.trim() }), t('trust.kek_rewrapped', { defaultValue: 'Secrets re-wrapped under the current KEK.' }))}>
          {t('trust.kek_rewrap', { defaultValue: 'Re-wrap all secrets (rotation)' })}</button>
      </fieldset>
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
          {PROVIDER_PURPOSES.map((p) => {
            const c = s.key_provider.by_purpose[p];
            const d = providerDraft[p] ?? { provider: c?.provider ?? 'local', key_id: c?.key_id ?? '', endpoint: c?.endpoint ?? '', key_version: c?.key_version ? String(c.key_version) : '' };
            const setD = (patch: Partial<typeof d>) => setProviderDraft((cur) => ({ ...cur, [p]: { ...d, ...patch } }));
            return (
              <li key={p} className="flex flex-wrap items-center gap-2" data-testid={`trust-provider-${p}`}>
                <span className="mono w-36">{p}</span>
                <select className="input w-auto" data-testid={`trust-provider-kind-${p}`} value={d.provider} onChange={(e) => setD({ provider: e.target.value })}>
                  {['local', 'hsm', 'kms', 'pkcs11', 'aws_kms', 'azure_key_vault', 'gcp_kms', 'vault'].map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <input className="input w-36" data-testid={`trust-provider-key-${p}`} value={d.key_id} onChange={(e) => setD({ key_id: e.target.value })} />
                <input className="input flex-1" data-testid={`trust-provider-endpoint-${p}`} value={d.endpoint} onChange={(e) => setD({ endpoint: e.target.value })} />
                <input className="input w-24" type="number" min={1} data-testid={`trust-provider-key-version-${p}`} value={d.key_version} onChange={(e) => setD({ key_version: e.target.value })} />
                <button type="button" className="btn" data-testid={`trust-provider-save-${p}`} disabled={busy || reason.trim().length < 3}
                  onClick={() => void saveSettings({ key_provider: { ...s.key_provider, by_purpose: { ...s.key_provider.by_purpose, [p]: { provider: d.provider, key_id: d.key_id, endpoint: d.endpoint, ...(d.key_version ? { key_version: Number(d.key_version) } : {}) } } }, ...(providerSecret ? { key_provider_secret: providerSecret } : {}) })}>
                  {t('trust.save')}</button>
                {d.provider !== 'local' && p !== 'seal_unlock' && (
                  <button type="button" className="btn" data-testid={`trust-provider-test-${p}`} disabled={busy}
                    onClick={() => void run(() => test.mutateAsync({ purpose: p, provider: d.provider, key_id: d.key_id || undefined, endpoint: d.endpoint || undefined, key_version: d.key_version ? Number(d.key_version) : undefined, ...(providerSecret ? { key_provider_secret: providerSecret } : {}) }), t('trust.provider_test_ok'))}>{t('trust.test')}</button>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.provider_secret')}
            <input className="input mt-1 font-normal" type="password" autoComplete="new-password" data-testid="trust-provider-secret" value={providerSecret} onChange={(e) => setProviderSecret(e.target.value)} /></label>
          <span className="text-sm text-mute" data-testid="trust-provider-secret-state">{s.activation_secrets?.key_provider ? t('trust.secret_stored') : t('trust.secret_none')}</span>
          <button type="button" className="btn" data-testid="trust-provider-wipe" disabled={busy || reason.trim().length < 3}
            onClick={() => void run(async () => { await wipe.mutateAsync({ kind: 'key_provider', reason: reason.trim() }); setProviderSecret(''); }, t('trust.wiped'))}>
            {t('trust.wipe')}</button>
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.vc')}</legend>
        <SwitchRow label={t('trust.vc_enabled')} testid="trust-vc-enabled" checked={s.verifiable_credential.external_consumer_enabled}
          onChange={(on) => void saveSettings({ verifiable_credential: { ...s.verifiable_credential, external_consumer_enabled: on } })} />
        <p className="text-sm text-mute" data-testid="trust-vc-did">{s.verifiable_credential.issuer_did || t('trust.vc_no_did')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.vc_did')}
            <input className="input mt-1 font-normal" data-testid="trust-vc-did-input" value={did} onChange={(e) => setDid(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('trust.vc_status_path')}
            <input className="input mt-1 font-normal" data-testid="trust-vc-status-path" value={statusPath} onChange={(e) => setStatusPath(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="trust-vc-save" disabled={busy || reason.trim().length < 3}
            onClick={() => void saveSettings({ verifiable_credential: { ...s.verifiable_credential, issuer_did: did.trim() || s.verifiable_credential.issuer_did, status_path: statusPath.trim() || s.verifiable_credential.status_path }, ...(vcKey ? { vc_signing_key_pem: vcKey } : {}) })}>
            {t('trust.save')}</button>
          <button type="button" className="btn" data-testid="trust-vc-generate" disabled={busy || reason.trim().length < 3}
            onClick={() => void saveSettings({ vc_generate_key: true })}>{t('trust.vc_generate')}</button>
          <button type="button" className="btn" data-testid="trust-vc-test" disabled={busy}
            onClick={() => void run(() => testVc.mutateAsync({ ...(did.trim() ? { issuer_did: did.trim() } : {}), ...(vcKey ? { vc_signing_key_pem: vcKey } : {}) }), t('trust.vc_test_ok'))}>{t('trust.test')}</button>
          <button type="button" className="btn" data-testid="trust-vc-wipe" disabled={busy || reason.trim().length < 3}
            onClick={() => void run(async () => { await wipe.mutateAsync({ kind: 'verifiable_credential', reason: reason.trim() }); setVcKey(''); setQrPayload(''); }, t('trust.wiped'))}>
            {t('trust.wipe')}</button>
        </div>
        <label className="block text-sm font-semibold">{t('trust.vc_key')}
          <textarea className="input mono mt-1 w-full font-normal" rows={3} data-testid="trust-vc-key" value={vcKey} onChange={(e) => setVcKey(e.target.value)} /></label>
        <p className="text-sm text-mute" data-testid="trust-vc-secret-state">{s.activation_secrets?.verifiable_credential ? t('trust.secret_stored') : t('trust.secret_none')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.vc_family')}
            <input className="input mt-1 font-normal" data-testid="trust-vc-family" value={vcFamily} onChange={(e) => setVcFamily(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('trust.vc_ref')}
            <input className="input mt-1 font-normal" data-testid="trust-vc-ref" value={vcRef} onChange={(e) => setVcRef(e.target.value)} /></label>
          <label className="text-sm font-semibold">{t('trust.vc_code')}
            <input className="input mt-1 font-normal" data-testid="trust-vc-code" value={vcCode} onChange={(e) => setVcCode(e.target.value)} /></label>
          <button type="button" className="btn btn-primary" data-testid="trust-vc-issue" disabled={busy || !vcFamily.trim() || !vcRef.trim() || !vcCode.trim()}
            onClick={() => void run(async () => {
              const r = (await issueVc.mutateAsync({ family: vcFamily.trim(), ref: vcRef.trim(), code: vcCode.trim() })) as { qr_payload?: string };
              setQrPayload(r.qr_payload ?? '');
            }, t('trust.vc_issued'))}>{t('trust.vc_issue')}</button>
        </div>
        {qrPayload && <p className="mono break-all text-xs" data-testid="trust-vc-qr">{qrPayload}</p>}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.sealed_keys')}</legend>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.excel_signing_key')}
            <input className="input mt-1 font-normal" type="password" autoComplete="new-password" data-testid="trust-excel-key" value={excelKey} onChange={(e) => setExcelKey(e.target.value)} /></label>
          <span className="text-sm text-mute">{s.activation_secrets?.excel_signing ? t('trust.secret_stored') : t('trust.secret_none')}</span>
          <button type="button" className="btn" data-testid="trust-excel-wipe" disabled={busy || reason.trim().length < 3}
            onClick={() => void run(async () => { await wipe.mutateAsync({ kind: 'excel_signing', reason: reason.trim() }); setExcelKey(''); }, t('trust.wiped'))}>{t('trust.wipe')}</button>
        </div>
        <label className="block text-sm font-semibold">{t('trust.vendor_public_key')}
          <textarea className="input mono mt-1 w-full font-normal" rows={3} data-testid="trust-vendor-pem" value={vendorPem} onChange={(e) => setVendorPem(e.target.value)} /></label>
        <label className="block text-sm font-semibold">{t('trust.license_public_key')}
          <textarea className="input mono mt-1 w-full font-normal" rows={3} data-testid="trust-license-pem" value={licensePem} onChange={(e) => setLicensePem(e.target.value)} /></label>
        <span className="text-sm text-mute">{s.activation_secrets?.vendor_keys ? t('trust.secret_stored') : t('trust.secret_none')}</span>
        <div className="flex flex-wrap items-end gap-2">
          <button type="button" className="btn btn-primary" data-testid="trust-sealed-keys-save" disabled={busy || reason.trim().length < 3 || (!excelKey && !vendorPem && !licensePem)}
            onClick={() => void saveSettings({ ...(excelKey ? { excel_signing_key: excelKey } : {}), ...(vendorPem ? { vendor_public_key_pem: vendorPem } : {}), ...(licensePem ? { license_public_key_pem: licensePem } : {}) })}>{t('trust.save')}</button>
          <button type="button" className="btn" data-testid="trust-vendor-wipe" disabled={busy || reason.trim().length < 3}
            onClick={() => void run(async () => { await wipe.mutateAsync({ kind: 'vendor_keys', reason: reason.trim() }); setVendorPem(''); setLicensePem(''); }, t('trust.wiped'))}>{t('trust.wipe')}</button>
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.oauth')}</legend>
        <SwitchRow label={t('trust.oauth_enabled')} testid="trust-oauth-enabled" checked={s.oauth_service.enabled}
          onChange={(on) => void saveSettings({ oauth_service: { ...s.oauth_service, enabled: on } })} />
        <div className="flex flex-wrap items-end gap-2">
          <button type="button" className="btn" data-testid="trust-oauth-test" disabled={busy}
            onClick={() => void run(() => testOAuth.mutateAsync({}), t('trust.oauth_test_ok'))}>{t('trust.test')}</button>
          <button type="button" className="btn" data-testid="trust-oauth-wipe" disabled={busy || reason.trim().length < 3}
            onClick={() => void run(async () => { await wipe.mutateAsync({ kind: 'oauth_service', reason: reason.trim() }); setSecret(''); setRevokeClientId(''); }, t('trust.oauth_wiped'))}>
            {t('trust.wipe')}</button>
        </div>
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
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('trust.oauth_client_id')}
            <input className="input mt-1 font-normal" data-testid="trust-oauth-revoke-id" value={revokeClientId} onChange={(e) => setRevokeClientId(e.target.value)} /></label>
          <button type="button" className="btn" data-testid="trust-oauth-revoke" disabled={busy || !revokeClientId.trim() || reason.trim().length < 3}
            onClick={() => void run(async () => { await oauthRevoke.mutateAsync({ client_id: revokeClientId.trim(), reason: reason.trim() }); setRevokeClientId(''); }, t('trust.oauth_revoked'))}>
            {t('trust.revoke')}</button>
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">{t('trust.keys')}</legend>
        <ul className="space-y-1 text-sm">
          {s.keys.map((k) => (
            <li key={`${k.purpose}/${k.kid}`} className="flex flex-wrap items-center gap-2" data-testid={`trust-key-${k.purpose}-${k.kid}`}>
              <span className="mono">{k.purpose}/{k.kid}</span><span>{t('trust.key_version')} {k.key_version ?? 1}</span><span>{k.status}</span>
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
              {['local', 'hsm', 'kms', 'pkcs11', 'aws_kms', 'azure_key_vault', 'gcp_kms', 'vault'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select></label>
          <button type="button" className="btn btn-primary" data-testid="trust-key-register" disabled={busy || !kid.trim()}
            onClick={() => void run(async () => { await register.mutateAsync({ purpose, kid: kid.trim(), provider, expires_at: null }); setKid(''); }, t('trust.key_registered'))}>
            {t('trust.register')}</button>
          <button type="button" className="btn" data-testid="trust-key-rotate" disabled={busy || !kid.trim() || reason.trim().length < 3}
            onClick={() => void run(async () => {
              const c = s.key_provider.by_purpose[purpose];
              await rotate.mutateAsync({ purpose, kid: kid.trim(), provider, key_id: c?.key_id, endpoint: c?.endpoint, expires_at: null, reason: reason.trim() });
              setKid('');
            }, t('trust.key_rotated'))}>
            {t('trust.rotate')}</button>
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
