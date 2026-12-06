import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { LIST_MOTION_SEED, type UiListMotion } from '@/api/listMotion';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Interface, extra card (MO-5, migration 1069): animation of list rows and cards and of counters. Saved with a reason, If-Match and an audit row
 * like the other interface features (ui.features, section list_motion). Display only; reduced motion, the Field app and long lists switch it off by themselves.
 */
export function ListMotionSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiListMotion | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="lmo-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { list_motion?: Partial<UiListMotion> };
  const v: UiListMotion = f ?? { ...LIST_MOTION_SEED, ...saved.list_motion };
  return (
    <section className="card space-y-3 p-4" data-testid="page-lmo">
      <div><h2 className="font-bold">{t('lmo.title')}</h2><p className="text-sm text-mute">{t('lmo.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="lmo-rows" checked={v.rows} onChange={(e) => setF({ ...v, rows: e.target.checked })} />
        {t('lmo.rows')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="lmo-counters" checked={v.counters} onChange={(e) => setF({ ...v, counters: e.target.checked })} />
        {t('lmo.counters')}
      </label>
      <FieldErr errs={errs} path="/sections/list_motion/rows" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="lmo-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="lmo-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="lmo-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="lmo-dialog" title={t('lmo.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, list_motion: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
