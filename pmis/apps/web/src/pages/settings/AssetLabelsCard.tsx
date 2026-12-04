import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAssetLabelsModule, useSetAssetLabelsModule } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';

/** 0.15.2450 (N-128): the Asset QR labels module switch. Off by default. On adds QR labels on warehouse items and equipment records and the scan-to-count tab. Audited, with a reason. */
export function AssetLabelsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAssetLabelsModule(), set = useSetAssetLabelsModule();
  const [on, setOn] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="assetlabels-loading" />;
  const cur = q.data;
  const enabled = on ?? cur.enabled;
  const dirty = enabled !== cur.enabled;
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="page-assetlabels-settings">
      <h2 className="font-bold">{t('assetLabelsSettings.title')}</h2>
      <p className="text-sm text-mute">{t('assetLabelsSettings.note')}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="assetlabels-enabled" checked={enabled} disabled={!cur.can_edit} onChange={(e) => setOn(e.target.checked)} />
        {t('assetLabelsSettings.enabled')}
      </label>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="assetlabels-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="assetlabels-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="assetlabels-dialog" title={t('assetLabelsSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setOn(null); } })}>
          <p className="text-sm text-mute">{t('assetLabelsSettings.confirm', { state: enabled ? t('assetLabelsSettings.on') : t('assetLabelsSettings.off') })}</p>
        </FormDialog>
      )}
    </section>
  );
}
