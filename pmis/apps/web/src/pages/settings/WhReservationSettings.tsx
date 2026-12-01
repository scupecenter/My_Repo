import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { WH_RESERVATIONS_SEED, type UiWhReservations } from '@/api/warehouseReservations';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > Warehouse (WH-10, migration 1542): the switch of site reservations (off by default) and the default days a reservation lasts.
 * Saved with a reason, If-Match and an audit row, like the other interface features (ui.features, section wh_reservations).
 */
export function WhReservationSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiWhReservations | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="whrs-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as Partial<UiFeatures>;
  const v: UiWhReservations = f ?? { ...WH_RESERVATIONS_SEED, ...saved.wh_reservations };
  return (
    <div className="space-y-4" data-testid="page-whrs">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('whr.set_title')}</h2><p className="text-sm text-mute">{t('whr.set_note')}</p></div>
        <label className="flex items-center gap-2 text-sm" title={t('whr.set_enabled_hint')}>
          <input type="checkbox" disabled={!can} data-testid="whrs-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
          {t('whr.set_enabled')}
        </label>
        <label className="block text-sm" title={t('whr.set_days_hint')}>
          <span className="font-semibold">{t('whr.set_days')}</span>
          <input type="number" className="input mt-1 w-32" disabled={!can} min={1} max={365} data-testid="whrs-days" value={v.default_days} onChange={(e) => setF({ ...v, default_days: Number(e.target.value) })} />
          <span className="ms-2 text-xs text-mute">1 – 365</span>
          <FieldErr errs={errs} path="/sections/wh_reservations/default_days" />
        </label>
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="whrs-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="whrs-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="whrs-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whrs-dialog" title={t('whr.set_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, wh_reservations: v }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
