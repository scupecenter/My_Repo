import { Download } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRotateUpdaterToken, useSaveUpdater, useUpdater, useUpdaterCommand, type UpdaterSettings } from '@/api/updater';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Security > Updates (999673): the on-prem pull updater. Off by
 * default; the independent host service does the signed pull/import, backup,
 * Expand-Migrate-Contract apply, /health gate and automatic rollback.
 */
export function UpdaterPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useUpdater();
  const save = useSaveUpdater(), command = useUpdaterCommand(), rotate = useRotateUpdaterToken();
  const [draft, setDraft] = useState<UpdaterSettings | null>(null);
  const [pending, setPending] = useState<'save' | 'check' | 'apply' | 'import' | 'rotate' | null>(null);
  const [file, setFile] = useState('');
  const [token, setToken] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="updater-loading" />;
  const cur = q.data;
  const v = draft ?? cur.settings;
  const dirty = JSON.stringify(v) !== JSON.stringify(cur.settings);
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? errText(m.error as never, t) : null);
  const close = () => setPending(null);

  return (
    <section className="card space-y-5 p-4" data-testid="page-updater">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Download size={16} aria-hidden />{t('updater.title')}</h2>
        <p className="text-sm text-mute">{t('updater.note')}</p>
      </div>
      <div className="space-y-3 text-sm">
        <label className="block">{t('updater.mode')}
          <select className="input ms-2" data-testid="updater-mode" value={v.mode}
            onChange={(e) => setDraft({ ...v, mode: e.target.value as UpdaterSettings['mode'] })}>
            {(['off', 'check_only', 'manual', 'auto'] as const).map((m) => <option key={m} value={m}>{t(`updater.mode_${m}`)}</option>)}
          </select>
        </label>
        <label className="block">{t('updater.feed_url')}
          <input className="input ms-2 w-96 max-w-full" data-testid="updater-feed" dir="ltr" value={v.feed_url}
            onChange={(e) => setDraft({ ...v, feed_url: e.target.value })} />
        </label>
        <label className="block">{t('updater.channel')}
          <select className="input ms-2" data-testid="updater-channel" value={v.channel}
            onChange={(e) => setDraft({ ...v, channel: e.target.value as UpdaterSettings['channel'] })}>
            <option value="stable">{t('updater.channel_stable')}</option>
            <option value="beta">{t('updater.channel_beta')}</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1">
            <input type="checkbox" data-testid="updater-window-enabled" checked={v.maintenance_window.enabled}
              onChange={(e) => setDraft({ ...v, maintenance_window: { ...v.maintenance_window, enabled: e.target.checked } })} />
            {t('updater.window')}
          </label>
          <label>{t('updater.window_start')}<input type="time" className="input ms-2" data-testid="updater-window-start" value={v.maintenance_window.start}
            onChange={(e) => setDraft({ ...v, maintenance_window: { ...v.maintenance_window, start: e.target.value } })} /></label>
          <label>{t('updater.window_end')}<input type="time" className="input ms-2" data-testid="updater-window-end" value={v.maintenance_window.end}
            onChange={(e) => setDraft({ ...v, maintenance_window: { ...v.maintenance_window, end: e.target.value } })} /></label>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" data-testid="updater-require-backup" checked={v.require_backup}
            onChange={(e) => setDraft({ ...v, require_backup: e.target.checked })} />
          <span>{t('updater.require_backup')}</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" data-testid="updater-airgapped" checked={v.airgapped}
            onChange={(e) => setDraft({ ...v, airgapped: e.target.checked })} />
          <span>{t('updater.airgapped')}</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" data-testid="updater-auto-rollback" checked={v.auto_rollback}
            onChange={(e) => setDraft({ ...v, auto_rollback: e.target.checked })} />
          <span>{t('updater.auto_rollback')}</span>
        </label>
        <button className="btn btn-accent" data-testid="updater-save" disabled={!dirty || !cur.can_edit} onClick={() => setPending('save')}>{t('updater.save')}</button>
      </div>

      <div className="space-y-2 border-t border-line pt-4 text-sm">
        <h3 className="font-semibold">{t('updater.commands')}</h3>
        <p className="text-mute">{cur.host_token_set ? t('updater.host_ready') : t('updater.host_missing')}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn" data-testid="updater-check" disabled={v.mode === 'off'} onClick={() => setPending('check')}>{t('updater.check')}</button>
          <button className="btn" data-testid="updater-apply" disabled={v.mode === 'off' || v.mode === 'check_only'} onClick={() => setPending('apply')}>{t('updater.apply')}</button>
          <button className="btn" data-testid="updater-rotate" onClick={() => setPending('rotate')}>{t('updater.rotate')}</button>
        </div>
        <label className="block">{t('updater.import_file')}
          <input className="input ms-2 w-80 max-w-full" data-testid="updater-import-file" dir="ltr" value={file} onChange={(e) => setFile(e.target.value)} />
          <button className="btn ms-2" data-testid="updater-import" disabled={!v.airgapped || !file} onClick={() => setPending('import')}>{t('updater.import')}</button>
        </label>
        {token && <p className="break-all" data-testid="updater-token">{t('updater.token_once')} <code dir="ltr">{token}</code></p>}
        <ul className="space-y-1" data-testid="updater-runs">
          {cur.runs.map((r) => (
            <li key={r.id}><span className="chip">{t(`updater.run_${r.status}`)}</span> <span dir="ltr">{r.version ?? ''}</span>
              <span className="text-mute"> {new Date(r.created_at).toLocaleString()}</span></li>
          ))}
        </ul>
        {cur.runs.length === 0 && <p className="text-mute">{t('updater.no_runs')}</p>}
      </div>

      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ reason, settings: v }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {pending === 'save' && (
        <FormDialog open onClose={close} testid="updater-dialog" title={t('updater.title')} busy={save.isPending} error={err(save)}
          onSubmit={(reason) => save.mutate({ reason, settings: v }, { onSuccess: () => { toast(t('settings.audited')); close(); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('updater.confirm_save')}</p>
        </FormDialog>
      )}
      {(pending === 'check' || pending === 'apply' || pending === 'import') && (
        <FormDialog open onClose={close} testid="updater-dialog" title={t(`updater.${pending}`)} busy={command.isPending} error={err(command)}
          onSubmit={(reason) => command.mutate({ reason, kind: pending, file: pending === 'import' ? file : undefined },
            { onSuccess: () => { toast(t('updater.queued')); close(); } })}>
          <p className="text-sm text-mute">{t('updater.confirm_command')}</p>
        </FormDialog>
      )}
      {pending === 'rotate' && (
        <FormDialog open onClose={close} testid="updater-dialog" title={t('updater.rotate')} busy={rotate.isPending} error={err(rotate)}
          onSubmit={(reason) => rotate.mutate({ reason }, { onSuccess: (r) => { setToken(r.token); close(); } })}>
          <p className="text-sm text-mute">{t('updater.confirm_rotate')}</p>
        </FormDialog>
      )}
    </section>
  );
}
