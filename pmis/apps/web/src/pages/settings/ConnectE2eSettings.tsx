import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { E2eSettings } from '@/api/e2e';
import { useApproveDevice, useCreateIdentity, useDeleteE2eSettings, useDeleteIdentity, useE2eDevices, useE2eDirectoryLog, useE2eDirectoryTest, useE2eIdentity, useE2eSettings, useRecoveryBackup, useRegisterDevice, useRevokeDevice, useSaveBackup, useSetE2eSettings } from '@/api/e2e';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { generateDeviceKeys, generateIdentityKey, generateRecoveryCode, createRecoveryBackup, getIdentityKey, importIdentityKey, openRecoveryBackup, storeDeviceKey, storeIdentityKey, supportsE2e } from '@/lib/e2eCrypto';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { ConnectE2eMobilePanel } from '@/components/mobile/ConnectE2eMobilePanel';

/**
 * Settings > Connect > End-to-end encryption (migration 9631, contract 0.15.9905; design docs/spec/connect-e2e-trust-model.md).
 * OFF by default: while off, no identity or device can be created and no thread can be encrypted. A change takes a
 * reason and a step-up and is audited (who, when, old and new value). Read-only without the admin.settings right.
 * This page is also where a person creates their identity key and registers this device: the private keys never leave
 * the device (IndexedDB), only the public keys go to the server. Rotation is per thread, from the thread view.
 */
export function ConnectE2eSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useE2eSettings(), set = useSetE2eSettings();
  const [draft, setDraft] = useState<E2eSettings | null>(null);
  const [open, setOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteSettingsOpen, setDeleteSettingsOpen] = useState(false);
  const [restoreCode, setRestoreCode] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  useEffect(() => { void supportsE2e().then(setSupported); }, []);
  const on = q.data?.enabled === true;
  const idq = useE2eIdentity(on), devq = useE2eDevices(on);
  const createIdentity = useCreateIdentity(), saveBackup = useSaveBackup();
  const registerDevice = useRegisterDevice(), approveDevice = useApproveDevice(), revokeDevice = useRevokeDevice();
  const deleteIdentity = useDeleteIdentity(), directoryTest = useE2eDirectoryTest();
  const deleteSettings = useDeleteE2eSettings(), recoveryBackup = useRecoveryBackup();
  const logq = useE2eDirectoryLog(q.data?.can_edit === true);
  if (!q.data) return <QueryFallback queries={[q]} testid="eset-loading" />;
  const cur = q.data;
  const base: E2eSettings = { enabled: cur.enabled, default_for_new_threads: cur.default_for_new_threads, allow_plain_threads: cur.allow_plain_threads, scope_direct: cur.scope_direct, scope_channels: cur.scope_channels, recovery_policy: cur.recovery_policy };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<E2eSettings>) => setDraft({ ...v, ...p });
  const toggle = (key: 'enabled' | 'default_for_new_threads' | 'allow_plain_threads' | 'scope_direct' | 'scope_channels', testid: string, label: string, note?: string, disabled = false) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || disabled} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );

  const createMyIdentity = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      const { publicKey, privateKey } = await generateIdentityKey();
      await storeIdentityKey(privateKey);
      await new Promise<void>((ok, bad) => createIdentity.mutate({ identity_public_key: publicKey }, { onSuccess: () => ok(), onError: (e) => bad(e) }));
      const code = generateRecoveryCode();
      setRecoveryCode(code);
      const backup = await createRecoveryBackup(privateKey, code);
      await new Promise<void>((ok, bad) => saveBackup.mutate({ recovery_backup: backup }, { onSuccess: () => ok(), onError: (e) => bad(e) }));
    } catch {
      setLocalError(t('eset.setup_failed'));
    } finally {
      setBusy(false);
    }
  };

  const registerThisDevice = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      const identityPrivate = await getIdentityKey();
      if (!identityPrivate) { setLocalError(t('eset.no_identity')); return; }
      const dev = await generateDeviceKeys(identityPrivate);
      const created = await new Promise<{ id: string }>((ok, bad) => registerDevice.mutate(
        { device_public_key: dev.devicePublicKey, device_signing_public_key: dev.deviceSigningPublicKey, certificate: dev.certificate },
        { onSuccess: (r) => ok(r), onError: (e) => bad(e) },
      ));
      await storeDeviceKey(created.id, dev.devicePrivateKey);
      // The thread view needs to know which device this browser is, to open its own envelopes.
      localStorage.setItem('connect-e2e-device-id', created.id);
      toast(t('eset.device_registered'));
    } catch {
      setLocalError(t('eset.setup_failed'));
    } finally {
      setBusy(false);
    }
  };

  const restoreMyIdentity = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      const sealed = await new Promise<{ has_recovery_backup: boolean; recovery_backup: string | null }>((ok, bad) =>
        recoveryBackup.mutate(undefined, { onSuccess: (r) => ok(r), onError: (e) => bad(e) }));
      if (!sealed.recovery_backup) { setLocalError(t('eset.restore_no_backup')); return; }
      const pkcs8 = await openRecoveryBackup(sealed.recovery_backup, restoreCode.trim());
      await storeIdentityKey(await importIdentityKey(pkcs8));
      setRestoreCode('');
      toast(t('eset.restored'));
    } catch {
      setLocalError(t('eset.restore_failed'));
    } finally {
      setBusy(false);
    }
  };

  const identity = idq.data;
  const devices = devq.data ?? [];
  return (
    <section className="card space-y-4 p-4" data-testid="page-e2e-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Lock size={16} aria-hidden />{t('eset.title')}</h2>
        <p className="text-sm text-mute">{t('eset.note')}</p>
      </div>
      {toggle('enabled', 'eset-enabled', 'eset.enabled', 'eset.enabled_note')}
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('eset.options')}</legend>
        {toggle('default_for_new_threads', 'eset-default-new', 'eset.default_for_new_threads', 'eset.default_for_new_threads_note', !v.enabled)}
        {toggle('allow_plain_threads', 'eset-allow-plain', 'eset.allow_plain_threads', 'eset.allow_plain_threads_note', !v.enabled)}
        {toggle('scope_direct', 'eset-scope-direct', 'eset.scope_direct', 'eset.scope_direct_note', !v.enabled)}
        {toggle('scope_channels', 'eset-scope-channels', 'eset.scope_channels', 'eset.scope_channels_note', !v.enabled)}
        <label className="block text-sm font-semibold">{t('eset.recovery_policy')}
          <select className="input mt-1 font-normal" data-testid="eset-recovery-policy" disabled={ro || !v.enabled} value={v.recovery_policy}
            onChange={(e) => patch({ recovery_policy: e.target.value as E2eSettings['recovery_policy'] })}>
            <option value="required">{t('eset.recovery_required')}</option>
            <option value="optional">{t('eset.recovery_optional')}</option>
            <option value="off">{t('eset.recovery_off')}</option>
          </select></label>
      </fieldset>
      <p className="text-xs text-mute" data-testid="eset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="eset-readonly">{t('threads.readonly')}</p>
        : <span className="flex flex-wrap gap-2">
            <button className="btn btn-accent" data-testid="eset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <button className="btn" data-testid="eset-delete-settings" onClick={() => setDeleteSettingsOpen(true)}>{t('eset.delete_settings')}</button>
          </span>}
      {!ro && (
        <div className="space-y-2">
          <button className="btn" data-testid="eset-test" disabled={directoryTest.isPending}
            onClick={() => directoryTest.mutate({ reason: 'Test the key directory from Settings' },
              { onSuccess: (r) => setTestResult(r.ok ? t('eset.test_ok') : r.detail), onError: (e) => setTestResult(errText(e, t)) })}>
            {t('eset.test_directory')}</button>
          {testResult && <p className="text-sm text-mute" data-testid="eset-test-result">{testResult}</p>}
          {logq.data && logq.data.rows.length > 0 && (
            <div className="space-y-1" data-testid="eset-directory-log">
              <h3 className="text-sm font-bold">{t('eset.directory_log')}</h3>
              <ul className="space-y-1 text-xs text-mute">
                {logq.data.rows.map((r) => (
                  <li key={r.id}><code>{r.action}</code>{r.key_fingerprint ? <> · <code>{r.key_fingerprint.slice(0, 16)}…</code></> : null} · {fmtDateTime(r.created_at, i18n.language === 'ar' ? 'ar' : 'en')}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <ConnectE2eMobilePanel />
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('eset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="eset-dialog" title={t('eset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="eset-confirm">{t('eset.confirm')}</p>
        </FormDialog>
      )}

      <div className="space-y-2 rounded border border-line p-3">
        <h3 className="flex items-center gap-2 text-sm font-bold"><KeyRound size={15} aria-hidden />{t('eset.my_identity')}</h3>
        {supported === false && <p className="text-sm text-mute" data-testid="eset-unsupported">{t('eset.unsupported')}</p>}
        {!on && <p className="text-sm text-mute" data-testid="eset-off-note">{t('eset.off_note')}</p>}
        {on && identity && !identity.has_identity && (
          <div className="space-y-2">
            <p className="text-sm text-mute">{t('eset.no_identity_note')}</p>
            <button className="btn" data-testid="eset-create-identity" disabled={busy || supported === false} onClick={() => void createMyIdentity()}>{t('eset.create_identity')}</button>
          </div>
        )}
        {on && identity?.has_identity && (
          <div className="space-y-1 text-sm">
            <p data-testid="eset-fingerprint">{t('eset.fingerprint')}: <code>{identity.identity_fingerprint}</code></p>
            <p data-testid="eset-backup">{identity.has_recovery_backup ? t('eset.backup_saved') : t('eset.backup_missing')}</p>
            <p className="text-xs text-mute">{t('eset.rotation_note')}</p>
            {identity.has_recovery_backup && (
              <div className="space-y-2 rounded border border-line p-3">
                <p className="font-semibold">{t('eset.restore_title')}</p>
                <p className="text-xs text-mute">{t('eset.restore_note')}</p>
                <label className="block text-sm font-semibold">{t('eset.restore_code')}
                  <input className="input mt-1 font-normal" type="password" autoComplete="off" data-testid="eset-restore-code"
                    value={restoreCode} onChange={(e) => setRestoreCode(e.target.value)} /></label>
                <button className="btn" data-testid="eset-restore" disabled={busy || supported === false || !restoreCode.trim()}
                  onClick={() => void restoreMyIdentity()}>{t('eset.restore')}</button>
              </div>
            )}
            <p className="text-xs text-mute">{t('eset.delete_identity_note')}</p>
            <button className="btn" data-testid="eset-delete-identity" onClick={() => setDeleteOpen(true)}>{t('eset.delete_identity')}</button>
          </div>
        )}
        {recoveryCode && (
          <div className="rounded border border-line p-3 text-sm" data-testid="eset-recovery">
            <p className="font-semibold">{t('eset.recovery_title')}</p>
            <p className="text-xs text-mute">{t('eset.recovery_note')}</p>
            <p className="mt-1"><code data-testid="eset-recovery-code">{recoveryCode}</code></p>
            <button className="btn mt-2" data-testid="eset-recovery-done" onClick={() => setRecoveryCode(null)}>{t('eset.recovery_done')}</button>
          </div>
        )}
        {localError && <p className="text-sm" role="alert" data-testid="eset-error">{localError}</p>}
      </div>

      {on && (
        <div className="space-y-2 rounded border border-line p-3">
          <h3 className="flex items-center gap-2 text-sm font-bold"><ShieldCheck size={15} aria-hidden />{t('eset.my_devices')}</h3>
          {identity?.has_identity && (
            <button className="btn" data-testid="eset-register-device" disabled={busy || supported === false} onClick={() => void registerThisDevice()}>{t('eset.register_device')}</button>
          )}
          {devices.length === 0 && <p className="text-sm text-mute" data-testid="eset-no-devices">{t('eset.no_devices')}</p>}
          <ul className="space-y-2">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`eset-device-${d.id}`}>
                <code>{d.fingerprint}</code>
                <span className="text-mute">{t(`eset.state_${d.state}`)}</span>
                {d.state === 'pending' && <button className="btn" data-testid={`eset-approve-${d.id}`} onClick={() => approveDevice.mutate(d.id)}>{t('eset.approve')}</button>}
                {d.state === 'active' && <button className="btn" data-testid={`eset-revoke-${d.id}`} onClick={() => revokeDevice.mutate(d.id)}>{t('eset.revoke')}</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {deleteSettingsOpen && (
        <FormDialog open onClose={() => setDeleteSettingsOpen(false)} testid="eset-delete-settings-dialog" title={t('eset.delete_settings')} busy={deleteSettings.isPending} error={deleteSettings.isError ? errText(deleteSettings.error, t) : null}
          onSubmit={(reason) => deleteSettings.mutate({ version: cur.version, reason }, { onSuccess: () => { toast(t('eset.settings_deleted')); setDeleteSettingsOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="eset-delete-settings-confirm">{t('eset.delete_settings_confirm')}</p>
          <p className="text-xs text-mute">{t('eset.delete_settings_note')}</p>
        </FormDialog>
      )}
      {deleteOpen && (
        <FormDialog open onClose={() => setDeleteOpen(false)} testid="eset-delete-dialog" title={t('eset.delete_identity')} busy={deleteIdentity.isPending} error={deleteIdentity.isError ? errText(deleteIdentity.error, t) : null}
          onSubmit={(reason) => deleteIdentity.mutate({ reason }, { onSuccess: () => { toast(t('eset.identity_deleted')); setDeleteOpen(false); } })}>
          <p className="text-sm text-mute" data-testid="eset-delete-confirm">{t('eset.delete_identity_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
