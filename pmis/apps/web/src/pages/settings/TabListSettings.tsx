import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { TAB_LIST_SEED, type UiTabList } from '@/api/tabList';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Interface, extra card (FINAL-U4b, migration 1058): arrow-key movement between the tabs of a tab strip. Saved with a reason, If-Match and an
 * audit row like the other interface features (ui.features, section tab_list). Display only.
 */
export function TabListSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiTabList | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="tabsx-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { tab_list?: Partial<UiTabList> };
  const v: UiTabList = f ?? { ...TAB_LIST_SEED, ...saved.tab_list };
  return (
    <section className="card space-y-3 p-4" data-testid="page-tabsx">
      <div><h2 className="font-bold">{t('tabsx.title')}</h2><p className="text-sm text-mute">{t('tabsx.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="tabsx-arrow-keys" checked={v.arrow_keys} onChange={(e) => setF({ ...v, arrow_keys: e.target.checked })} />
        {t('tabsx.arrow_keys')}
      </label>
      <FieldErr errs={errs} path="/sections/tab_list/arrow_keys" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="tabsx-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="tabsx-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="tabsx-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="tabsx-dialog" title={t('tabsx.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, tab_list: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
