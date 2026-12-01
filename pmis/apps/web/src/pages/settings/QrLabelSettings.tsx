import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { QR_LABELS_SEED, type UiQrLabels } from '@/api/qrLabels';
import { useRegisterDefs } from '@/api/registers';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Records, second card (WH-4, migration 1519): which registers show a QR label button on a record, and whether warehouse items show one. Saved with a
 * reason, If-Match and an audit row like the other interface features (ui.features, section qr_labels). Display only, off by default.
 */
export function QrLabelSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const defs = useRegisterDefs();
  const [f, setF] = useState<UiQrLabels | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="qrs-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { qr_labels?: Partial<UiQrLabels> };
  const v: UiQrLabels = f ?? { ...QR_LABELS_SEED, ...saved.qr_labels };
  const toggle = (key: string, on: boolean) => setF({ ...v, registers: on ? [...v.registers, key] : v.registers.filter((k) => k !== key) });
  return (
    <section className="card space-y-3 p-4" data-testid="page-qrs">
      <div><h2 className="font-bold">{t('qrl.set_title')}</h2><p className="text-sm text-mute">{t('qrl.set_note')}</p></div>
      <fieldset className="space-y-1" title={t('qrl.set_registers')}>
        <legend className="text-sm font-semibold">{t('qrl.set_registers')}</legend>
        <div className="grid gap-1 sm:grid-cols-2">
          {(defs.data ?? []).map((d) => (
            <label key={d.register_key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={!can} data-testid={`qrs-reg-${d.register_key}`} checked={v.registers.includes(d.register_key)} onChange={(e) => toggle(d.register_key, e.target.checked)} />
              {(i18n.language === 'ar' && d.name_ar) || d.name_en}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm" title={t('qrl.set_warehouse_hint')}>
        <input type="checkbox" disabled={!can} data-testid="qrs-warehouse" checked={v.warehouse} onChange={(e) => setF({ ...v, warehouse: e.target.checked })} />
        {t('qrl.set_warehouse')}
      </label>
      <FieldErr errs={errs} path="/sections/qr_labels/registers" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="qrs-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="qrs-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="qrs-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="qrs-dialog" title={t('qrl.set_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, qr_labels: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
