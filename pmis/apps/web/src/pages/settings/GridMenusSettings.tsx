import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { GRID_MENUS_SEED, type UiGridMenus } from '@/api/uiGridMenus';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Tables, second card (0.15.1650, migration 1650): the menus of the register grids - the multi-column
 * sort, the value checklist and the totals row. Saved with a reason, If-Match and an audit row like the
 * other interface features (ui.features, section grid_menus). Display only.
 */
export function GridMenusSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiGridMenus | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="gm-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { grid_menus?: Partial<UiGridMenus> };
  const v: UiGridMenus = f ?? { ...GRID_MENUS_SEED, ...saved.grid_menus };
  return (
    <section className="card space-y-3 p-4" data-testid="page-grid-menus">
      <div><h2 className="font-bold">{t('ui.gm_title')}</h2><p className="text-sm text-mute">{t('ui.gm_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="gm-sort" checked={v.sort} onChange={(e) => setF({ ...v, sort: e.target.checked })} />
        {t('ui.gm_sort')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="gm-filter" checked={v.filter} onChange={(e) => setF({ ...v, filter: e.target.checked })} />
        {t('ui.gm_filter')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="gm-totals" checked={v.totals} onChange={(e) => setF({ ...v, totals: e.target.checked })} />
        {t('ui.gm_totals')}
      </label>
      <FieldErr errs={errs} path="/sections/grid_menus/sort" />
      <FieldErr errs={errs} path="/sections/grid_menus/filter" />
      <FieldErr errs={errs} path="/sections/grid_menus/totals" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="gm-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="gm-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="gm-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="gm-dialog" title={t('ui.gm_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, grid_menus: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
