import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { CALENDAR_VIEWS, VIEW_SWITCH_SEED, type UiViewSwitch } from '@/api/viewSwitch';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > View switch: the calendar view a screen opens with, and whether a screen keeps the last view a person chose (on that
 * device). Saved with a reason, If-Match and an audit row, like the other interface features (ui.features, section view_switch). Display only.
 */
export function ViewSwitchSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiViewSwitch | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="vss-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { view_switch?: Partial<UiViewSwitch> };
  const v: UiViewSwitch = f ?? { ...VIEW_SWITCH_SEED, ...saved.view_switch };
  return (
    <div className="space-y-4" data-testid="page-vss">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('vss.default_title')}</h2><p className="text-sm text-mute">{t('vss.default_note')}</p></div>
        <select className="input w-auto" disabled={!can} data-testid="vss-default" value={v.calendar_default} onChange={(e) => setF({ ...v, calendar_default: e.target.value as UiViewSwitch['calendar_default'] })}>
          {CALENDAR_VIEWS.map((k) => <option key={k} value={k}>{t(`calview.view_${k}`)}</option>)}
        </select>
        <FieldErr errs={errs} path="/sections/view_switch/calendar_default" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="vss-remember" checked={v.remember} onChange={(e) => setF({ ...v, remember: e.target.checked })} />
          {t('vss.remember')}
        </label>
        <p className="text-xs text-mute">{t('vss.remember_note')}</p>
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="vss-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="vss-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="vss-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="vss-dialog" title={t('vss.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, view_switch: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
