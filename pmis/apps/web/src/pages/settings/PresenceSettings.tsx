import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { UI_PRESENCE_SEED, type UiPresence } from '@/api/presenceUi';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Interface (Who is working b3, migration 4835): the per-surface switch of the co-editing presence. Saved with a
 * reason, If-Match and an audit row like the other interface features (ui.features, section presence). Display only: the roster lists
 * only records the reader may already open, so the switch never changes what anyone can see.
 */
export function PresenceSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiPresence | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="upresence-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { presence?: Partial<UiPresence> };
  const v: UiPresence = f ?? { ...UI_PRESENCE_SEED, ...saved.presence };
  const row = (k: keyof UiPresence) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" disabled={!can} data-testid={`upresence-${k}`} checked={v[k]} onChange={(e) => setF({ ...v, [k]: e.target.checked })} />
      {t(`upresence.${k}`)}
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-upresence">
      <div><h2 className="font-bold">{t('upresence.title')}</h2><p className="text-sm text-mute">{t('upresence.note')}</p></div>
      {row('registers')}
      {row('record')}
      <FieldErr errs={errs} path="/sections/presence/registers" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="upresence-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="upresence-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="upresence-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="upresence-dialog" title={t('upresence.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, presence: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
