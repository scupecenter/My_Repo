import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DATA_HUB_SEED, HUB_SCREENS, HUB_VIEWS, HUB_WIDGETS, type HubScreen, type HubView, type HubWidget, type UiDataHub } from '@/api/dataHub';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Administration > Settings > Screens > Data hub: every Data hub setting in one place. Which widgets show on the landing page, whether the Uploads & batches
 * entry carries its count badge, and the default view of each records-style page (cards, rows, table, compact list). A person can still choose another view
 * on a page; that choice stays on their device. Saved with a reason, If-Match and an audit row, like the other interface features (ui.features, section data_hub).
 */
export function DataHubSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiDataHub | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dh-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const saved = q.data.sections as Partial<UiFeatures>;
  const base: UiDataHub = { ...DATA_HUB_SEED, ...saved.data_hub, widgets: { ...DATA_HUB_SEED.widgets, ...saved.data_hub?.widgets }, default_view: { ...DATA_HUB_SEED.default_view, ...saved.data_hub?.default_view } };
  const v = f ?? base;
  return (
    <div className="space-y-4" data-testid="page-dh-settings">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('dhs.widgets_title')}</h2><p className="text-sm text-mute">{t('dhs.widgets_note')}</p></div>
        <SaveModelNote model="button" />
        {HUB_WIDGETS.map((k: HubWidget) => (
          <SwitchRow key={k} label={t(`dhs.widget_${k}`)} checked={v.widgets[k]} disabled={!can} testid={`dh-widget-${k}`} def={DATA_HUB_SEED.widgets[k]} onChange={(on) => setF({ ...v, widgets: { ...v.widgets, [k]: on } })} />
        ))}
        <SwitchRow label={t('dhs.badge')} checked={v.badge} disabled={!can} testid="dh-badge" def={DATA_HUB_SEED.badge} onChange={(on) => setF({ ...v, badge: on })} />
          <label key={k} className="flex items-center gap-2 text-sm">
            <PlainInput type="yes_no" code="field" value={(v.widgets[k]) ? 'true' : ''} onChange={(nv) => setF({ ...v, widgets: { ...v.widgets, [k]: (nv === 'true') } })} disabled={!can} extra={{ testid: `dh-widget-${k}` }} />
            {t(`dhs.widget_${k}`)}
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <PlainInput type="yes_no" code="dh-badge" value={(v.badge) ? 'true' : ''} onChange={(nv) => setF({ ...v, badge: (nv === 'true') })} disabled={!can} extra={{ testid: "dh-badge" }} />
          {t('dhs.badge')}
        </label>
        <label className="block text-sm font-semibold">{t('dhs.change_days')}
          <PlainInput type="number" code="dh-change-days" value={String(v.change_days ?? 45)} onChange={(nv) => setF({ ...v, change_days: Number(nv) })} disabled={!can} extra={{ min: 7, max: 365, className: "input mt-1 w-28 font-normal", testid: "dh-change-days" }} />
          <span className="mt-1 block text-xs font-normal text-mute">{t('dhs.change_days_note')}</span>
          <FieldErr errs={errs} path="/sections/data_hub/change_days" />
        </label>
      </section>
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('dhs.views_title')}</h2><p className="text-sm text-mute">{t('dhs.views_note')}</p></div>
        {HUB_SCREENS.map((k: HubScreen) => (
          <fieldset key={k} className="space-y-1" disabled={!can}>
            <legend className="text-sm font-semibold">{t(`dhs.screen_${k}`)}</legend>
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t(`dhs.screen_${k}`)}>
              {HUB_VIEWS.map((x: HubView) => (
                <button key={x} type="button" role="radio" aria-checked={v.default_view[k] === x} data-testid={`dh-view-${k}-${x}`} title={t(`dhs.view_${x}`)}
                  onClick={() => setF({ ...v, default_view: { ...v.default_view, [k]: x } })}
                  className={`btn px-2 py-1 text-xs ${v.default_view[k] === x ? 'btn-accent' : ''}`}>{t(`dhs.view_${x}`)}</button>
              ))}
            </div>
            <FieldErr errs={errs} path={`/sections/data_hub/default_view/${k}`} />
          </fieldset>
        ))}
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="dh-save" data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="dh-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="dh-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, data_hub: v }, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dh-dialog" title={t('dhs.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, data_hub: v }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
