import { DownloadCloud } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApproveUpdate, useImportUpdateBundle, useRotateHostToken, useSaveUpdaterSettings, useUpdaterState } from '@/api/updater';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * On-prem updater centre (items 118-123, migration 97031), reached from
 * Settings > Data. An operational centre (approve/import/run journal), not a
 * schema-driven settings page: it lives with the operational pages, while
 * every updater.* key is declared in settings_registry (97031). The host
 * service outside the API pulls a signed manifest/package (or imports one
 * air-gapped bundle), verifies Ed25519 + SHA-256, refuses older versions,
 * backs up, migrates expand -> health -> contract and rolls back on failure.
 * This screen only configures updater.* and approves one exact version.
 * Off by default; System Admin only (the API answers 403 to anyone else).
 */
export function UpdaterSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const q = useUpdaterState();
  const save = useSaveUpdaterSettings(); const approve = useApproveUpdate(); const importBundle = useImportUpdateBundle(); const rotate = useRotateHostToken();
  const [draft, setDraft] = useState<Record<string, string | boolean> | null>(null);
  const [pending, setPending] = useState<'save' | 'approve' | 'import' | 'rotate' | null>(null);
  const [hostToken, setHostToken] = useState('');
  const [version, setVersion] = useState('');
  const [bundleText, setBundleText] = useState('');
  if (q.isError && (q.error as { status?: number }).status === 403) {
    return <section className="card p-4" data-testid="updater-readonly"><p className="text-sm text-mute">{t('updater.readonly')}</p></section>;
  }
  if (!q.data) return <QueryFallback queries={[q]} testid="updater-loading" />;
  const s = q.data.settings;
  const win = (s['updater.maintenance_window'] ?? { start: '01:00', end: '05:00' }) as { start?: string; end?: string };
  const v = {
    mode: String(s['updater.mode'] ?? 'off'), feed_url: String(s['updater.feed_url'] ?? ''),
    start: win.start ?? '01:00', end: win.end ?? '05:00',
    require_backup: s['updater.require_backup'] !== false,
    allow_airgapped_import: s['updater.allow_airgapped_import'] !== false,
    signing_public_key: String(s['updater.signing_public_key'] ?? ''),
    channel: String(s['updater.channel'] ?? 'stable'),
    health_url: String(s['updater.health_url'] ?? ''),
    auto_rollback: s['updater.auto_rollback'] !== false,
    ...(draft ?? {}),
  };
  const set = (k: string, val: string | boolean) => setDraft({ ...(draft ?? {}), [k]: val });
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? errText(m.error as never, t) : null);
  const payload = (reason: string) => ({
    mode: v.mode as 'off' | 'check_only' | 'manual_approve' | 'auto_in_window', feed_url: String(v.feed_url),
    maintenance_window: { days: [], start: String(v.start), end: String(v.end) },
    require_backup: Boolean(v.require_backup), allow_airgapped_import: Boolean(v.allow_airgapped_import),
    signing_public_key: String(v.signing_public_key), channel: String(v.channel),
    auto_rollback: Boolean(v.auto_rollback), health_url: String(v.health_url), reason,
  });

  return (
    <section className="card space-y-5 p-4" data-testid="page-updater">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><DownloadCloud size={16} aria-hidden />{t('updater.title')}</h2>
        <p className="text-sm text-mute">{t('updater.note')}</p>
        <p className="text-sm" data-testid="updater-current">{t('updater.current', { version: String(s['updater.current_version'] ?? '') || '—' })}</p>
      </div>
      <div className="space-y-3 text-sm">
        <label className="block">{t('updater.mode')}
          <select className="input ms-2" data-testid="updater-mode" value={String(v.mode)} onChange={(e) => set('mode', e.target.value)}>
            <option value="off">{t('updater.mode_off')}</option>
            <option value="check_only">{t('updater.mode_check_only')}</option>
            <option value="manual_approve">{t('updater.mode_manual')}</option>
            <option value="auto_in_window">{t('updater.mode_auto')}</option>
          </select>
        </label>
        <label className="block">{t('updater.feed_url')}
          <input className="input ms-2 w-96 max-w-full" data-testid="updater-feed" dir="ltr" value={String(v.feed_url)} onChange={(e) => set('feed_url', e.target.value)} placeholder="https://updates.example.com/manifest.json" />
        </label>
        <div className="flex flex-wrap gap-3">
          <label>{t('updater.window_start')}<input type="time" className="input ms-2" data-testid="updater-window-start" value={String(v.start)} onChange={(e) => set('start', e.target.value)} /></label>
          <label>{t('updater.window_end')}<input type="time" className="input ms-2" data-testid="updater-window-end" value={String(v.end)} onChange={(e) => set('end', e.target.value)} /></label>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="updater-require-backup" checked={Boolean(v.require_backup)} onChange={(e) => set('require_backup', e.target.checked)} />{t('updater.require_backup')}</label>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="updater-allow-airgapped" checked={Boolean(v.allow_airgapped_import)} onChange={(e) => set('allow_airgapped_import', e.target.checked)} />{t('updater.allow_airgapped')}</label>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="updater-auto-rollback" checked={Boolean(v.auto_rollback)} onChange={(e) => set('auto_rollback', e.target.checked)} />{t('updater.auto_rollback')}</label>
        <label className="block">{t('updater.channel')}
          <input className="input ms-2 w-48" data-testid="updater-channel" dir="ltr" value={String(v.channel)} onChange={(e) => set('channel', e.target.value)} placeholder="stable" />
        </label>
        <label className="block">{t('updater.health_url')}
          <input className="input ms-2 w-96 max-w-full" data-testid="updater-health-url" dir="ltr" value={String(v.health_url)} onChange={(e) => set('health_url', e.target.value)} placeholder="http://127.0.0.1:3000/api/v1/health" />
        </label>
        <label className="block">{t('updater.public_key')}
          <textarea className="input mt-1 w-full" rows={4} dir="ltr" data-testid="updater-public-key" value={String(v.signing_public_key)} onChange={(e) => set('signing_public_key', e.target.value)} />
        </label>
        <p className="text-xs text-mute">{t(q.data.report_token_set ? 'updater.report_token_set' : 'updater.report_token_unset')}</p>
        <p className="text-xs text-mute" data-testid="updater-host-activation">{t('updater.host_activation')}</p>
        <button type="button" className="btn" data-testid="updater-rotate-token" onClick={() => setPending('rotate')}>{t('updater.rotate_token')}</button>
        {hostToken && <p className="text-xs" data-testid="updater-host-token"><span className="text-mute">{t('updater.rotate_token_note')}</span> <code dir="ltr" className="break-all">{hostToken}</code></p>}
        <button type="button" className="btn btn-accent" data-testid="updater-save" disabled={!draft} onClick={() => setPending('save')}>{t('updater.save')}</button>
      </div>

      <div className="space-y-2 border-t border-line pt-4 text-sm">
        <h3 className="font-semibold">{t('updater.approve_title')}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input w-40" data-testid="updater-approve-version" dir="ltr" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.2.3" />
          <button type="button" className="btn" data-testid="updater-approve" disabled={!version.trim()} onClick={() => setPending('approve')}>{t('updater.approve')}</button>
        </div>
        <label className="block">{t('updater.import_title')}
          <input type="file" className="input mt-1" data-testid="updater-import-file" accept=".json,application/json"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setBundleText); }} />
        </label>
        <button type="button" className="btn" data-testid="updater-import" disabled={!bundleText} onClick={() => setPending('import')}>{t('updater.import')}</button>
      </div>

      <div className="space-y-2 border-t border-line pt-4 text-sm">
        <h3 className="font-semibold">{t('updater.runs')}</h3>
        {q.data.runs.length === 0 && <p className="text-mute" data-testid="updater-runs-none">{t('updater.runs_none')}</p>}
        <ul className="space-y-1" data-testid="updater-runs">
          {q.data.runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2">
              <span className="chip">{t(`updater.state_${r.state}`, { defaultValue: r.state })}</span>
              <span dir="ltr">{r.from_version ?? '—'} → {r.to_version}</span>
              <span className="text-mute">{fmtDateTime(r.created_at, ar ? 'ar' : 'en')}</span>
              {r.detail && <span className="text-mute">{r.detail}</span>}
            </li>
          ))}
        </ul>
      </div>

      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(payload(reason), { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {pending === 'save' && (
        <FormDialog open onClose={() => setPending(null)} testid="updater-dialog" title={t('updater.title')} busy={save.isPending} error={err(save)}
          onSubmit={(reason) => save.mutate(payload(reason), { onSuccess: () => { toast(t('settings.audited')); setPending(null); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('updater.confirm_save')}</p>
        </FormDialog>
      )}
      {pending === 'rotate' && (
        <FormDialog open onClose={() => setPending(null)} testid="updater-dialog" title={t('updater.rotate_token')} busy={rotate.isPending} error={err(rotate)}
          onSubmit={(reason) => rotate.mutate({ reason }, { onSuccess: (d) => { setHostToken(d.token); toast(t('settings.audited')); setPending(null); } })}>
          <p className="text-sm text-mute">{t('updater.confirm_rotate')}</p>
        </FormDialog>
      )}
      {pending === 'approve' && (
        <FormDialog open onClose={() => setPending(null)} testid="updater-dialog" title={t('updater.approve_title')} busy={approve.isPending} error={err(approve)}
          onSubmit={(reason) => approve.mutate({ version: version.trim(), reason }, { onSuccess: () => { toast(t('settings.audited')); setPending(null); } })}>
          <p className="text-sm text-mute">{t('updater.confirm_approve', { version: version.trim() })}</p>
        </FormDialog>
      )}
      {pending === 'import' && (
        <FormDialog open onClose={() => setPending(null)} testid="updater-dialog" title={t('updater.import_title')} busy={importBundle.isPending} error={err(importBundle)}
          onSubmit={(reason) => {
            try {
              const bundle = JSON.parse(bundleText) as { manifest: Record<string, unknown>; package_base64: string };
              importBundle.mutate({ manifest: bundle.manifest, package_base64: bundle.package_base64, reason },
                { onSuccess: () => { toast(t('settings.audited')); setPending(null); setBundleText(''); } });
            } catch { toast(t('updater.import_invalid')); }
          }}>
          <p className="text-sm text-mute">{t('updater.confirm_import')}</p>
        </FormDialog>
      )}
    </section>
  );
}
