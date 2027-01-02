import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveStorageProtection, useStorageProtection, type StorageProtection } from '@/api/storageProtection';
import { FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Settings > Documents > Storage, second section (file protection item 9):
 * signed download link lifetime/one-time use and retention/auto-delete.
 * Auto-delete only ever removes unreferenced, quarantined or stale unscanned
 * objects older than the retention period; referenced files and legal holds
 * are excluded by the server selector.
 */
export function StorageProtectionSettings() {
  const q = useStorageProtection();
  if (!q.data) return null;
  // Keyed by the settings version: the form seeds its fields from the loaded
  // values on mount and re-seeds after a save bumps the version, without
  // syncing state inside an effect.
  return <StorageProtectionForm key={q.data.version} cur={q.data} />;
}

function StorageProtectionForm({ cur }: { cur: StorageProtection }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveStorageProtection();
  const [open, setOpen] = useState(false);
  const [ttl, setTtl] = useState(cur.download_link_ttl_minutes);
  const [oneTime, setOneTime] = useState(cur.download_link_one_time);
  const [autoDelete, setAutoDelete] = useState(cur.auto_delete_enabled);
  const [retention, setRetention] = useState(cur.retention_days);
  const [batch, setBatch] = useState(cur.purge_batch);
  const dirty = ttl !== cur.download_link_ttl_minutes || oneTime !== cur.download_link_one_time
    || autoDelete !== cur.auto_delete_enabled || retention !== cur.retention_days || batch !== cur.purge_batch;
  const valid = ttl >= 1 && ttl <= 1440 && retention >= 0 && retention <= 3650 && batch >= 1 && batch <= 1000;
  return (
    <section className="card space-y-3 p-4" data-testid="settings-storage-protection">
      <div><h2 className="font-bold">{t('sp9.title')}</h2><p className="text-sm text-mute">{t('sp9.note')}</p></div>
      <div className="grid max-w-xl gap-3 text-sm sm:grid-cols-2">
        <label className="space-y-1">{t('sp9.ttl')}
          <input type="number" className="input w-full" data-testid="sp9-ttl" min={1} max={1440} value={ttl}
            onChange={(e) => setTtl(Number(e.target.value))} /></label>
        <label className="space-y-1">{t('sp9.retention')}
          <input type="number" className="input w-full" data-testid="sp9-retention" min={0} max={3650} value={retention}
            onChange={(e) => setRetention(Number(e.target.value))} /></label>
        <label className="space-y-1">{t('sp9.batch')}
          <input type="number" className="input w-full" data-testid="sp9-batch" min={1} max={1000} value={batch}
            onChange={(e) => setBatch(Number(e.target.value))} /></label>
        <label className="flex items-center gap-2">
          <input type="checkbox" data-testid="sp9-one-time" checked={oneTime} onChange={(e) => setOneTime(e.target.checked)} />
          {t('sp9.one_time')}</label>
        <label className="flex items-center gap-2">
          <input type="checkbox" data-testid="sp9-auto-delete" checked={autoDelete} onChange={(e) => setAutoDelete(e.target.checked)} />
          {t('sp9.auto_delete')}</label>
      </div>
      <button type="button" className="btn btn-accent" data-testid="sp9-save" disabled={!dirty || !valid || save.isPending}
        onClick={() => setOpen(true)}>{t('sp9.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sp9-dialog" title={t('sp9.title')} busy={save.isPending}
          onSubmit={(reason) => save.mutate({
            version: cur.version,
            body: {
              reason, download_link_ttl_minutes: ttl, download_link_one_time: oneTime,
              auto_delete_enabled: autoDelete, retention_days: retention, purge_batch: batch,
            },
          }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
