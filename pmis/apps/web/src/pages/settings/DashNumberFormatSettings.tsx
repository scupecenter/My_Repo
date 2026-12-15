import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DASH_NUMBER_FORMAT_SEED, type UiDashNumberFormat } from '@/api/dashNumberFormat';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { LoadingSkeleton } from '@/components/States';

/**
 * Settings > Screens > Dashboard, card (DB-P12, migration 1071): the one number format of the dashboard (thousands separator, digit style). Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_number_format). Display only.
 */
export function DashNumberFormatSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiDashNumberFormat | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dnf-error">{errText(q.error, t)}</p>;
  if (!q.data) return <LoadingSkeleton rows={3} />;
  const saved = q.data.sections as unknown as { dash_number_format?: Partial<UiDashNumberFormat> };
  const v: UiDashNumberFormat = f ?? { ...DASH_NUMBER_FORMAT_SEED, ...saved.dash_number_format };
  return (
    <section className="card space-y-3 p-4" data-testid="page-dnf">
      <div><h2 className="font-bold">{t('dnf.title')}</h2><p className="text-sm text-mute">{t('dnf.note')}</p></div>
      <SaveModelNote model="button" />
      <SwitchRow label={t('dnf.grouping')} checked={v.grouping} disabled={!can} testid="dnf-grouping" def={DASH_NUMBER_FORMAT_SEED.grouping} onChange={(on) => setF({ ...v, grouping: on })} />
      <SwitchRow label={t('dnf.arabic_digits')} checked={v.arabic_digits} disabled={!can} testid="dnf-arabic-digits" def={DASH_NUMBER_FORMAT_SEED.arabic_digits} onChange={(on) => setF({ ...v, arabic_digits: on })} />
      <FieldErr errs={errs} path="/sections/dash_number_format/grouping" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="dnf-save" data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="dnf-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="dnf-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_number_format: v } as never, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dnf-dialog" title={t('dnf.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_number_format: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
