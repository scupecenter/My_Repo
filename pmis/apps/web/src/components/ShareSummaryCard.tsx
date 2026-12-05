import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';

/** N-073: the settings of the site summary share (ui.features section `share`), shown in Settings > Notifications > Outbound. */
export function ShareSummaryCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiFeatures['share'] | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  if (!q.data) return null;
  const cur = f ?? { ...UI_FEATURES_SEED.share, ...q.data.sections.share };
  return (
    <section className="rounded-md border border-line p-3 text-sm" data-testid="outbound-share">
      <h3 className="font-semibold">{t('siteShare.title')}</h3>
      <p className="text-xs text-mute">{t('siteShare.note')}</p>
      <label className="mt-2 flex items-center gap-2"><input type="checkbox" disabled={!can} data-testid="share-site-summary" checked={cur.site_summary} onChange={(e) => setF({ ...cur, site_summary: e.target.checked })} />{t('siteShare.enable')}</label>
      <label className="mt-1 flex items-center gap-2"><input type="checkbox" disabled={!can || !cur.site_summary} data-testid="share-whatsapp" checked={cur.whatsapp} onChange={(e) => setF({ ...cur, whatsapp: e.target.checked })} />{t('siteShare.whatsapp_enable')}</label>
      {can && <div className="mt-2 flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="share-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="share-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
      </div>}
      {open && f && (
        <FormDialog open onClose={() => setOpen(false)} testid="share-dialog" title={t('siteShare.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, share: f }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
