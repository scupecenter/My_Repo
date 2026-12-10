import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { ALERTS_DIGEST_SEED, DIGEST_PARTS, type UiAlertsDigest } from '@/api/alertsDigest';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';

/**
 * The Digest tab of the notifications and alerts screen (R11, migration 1576). One switch and what goes in. Off by default.
 * Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section alerts_digest).
 * The tab is wired into the screen by the owner of that screen; this file only holds the content.
 */
export function DigestTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiAlertsDigest | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dg-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { alerts_digest?: Partial<UiAlertsDigest> };
  const v: UiAlertsDigest = f ?? { ...ALERTS_DIGEST_SEED, ...saved.alerts_digest };
  const set = (p: Partial<UiAlertsDigest>) => setF({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-alerts-digest">
      <div><h2 className="font-bold">{t('alertsDigest.title')}</h2><p className="text-sm text-mute">{t('alertsDigest.note')}</p></div>
      <div className="space-y-2" title={t('alertsDigest.enabled_hint')}>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="dg-enabled" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          {t('alertsDigest.enabled')}
        </label>
        <p className="text-xs text-mute">{t('alertsDigest.enabled_hint')}</p>
      </div>
      <fieldset className="space-y-1">
        {DIGEST_PARTS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can || !v.enabled} data-testid={`dg-${k}`} checked={v[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<UiAlertsDigest>)} />
            {t(`alertsDigest.${k}`)}
          </label>
        ))}
      </fieldset>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="dg-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="dg-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="dg-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dg-dialog" title={t('alertsDigest.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, alerts_digest: v } as never, reason, version: q.data.version }, { onSuccess: () => { setOpen(false); setF(null); toast(t('settings.audited')); } })} />
      )}
    </section>
  );
}
