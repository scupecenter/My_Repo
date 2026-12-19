import { DASH_NUMBER_FORMAT_SEED, type UiDashNumberFormat } from '@/api/dashNumberFormat';
import { DashSwitchSettings } from './DashSwitchSettings';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Settings > Screens > Dashboard, card (DB-P12, migration 1071): the one number format of the dashboard (thousands separator, digit style). Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_number_format). Display only.
 */
export function DashNumberFormatSettings() {
  return (
    <DashSwitchSettings
      prefix="dnf"
      section="dash_number_format"
      seed={DASH_NUMBER_FORMAT_SEED}
      fields={[{ key: 'grouping', testidSuffix: 'grouping' }, { key: 'arabic_digits', testidSuffix: 'arabic-digits' }]}
    />
    <section className="card space-y-3 p-4" data-testid="page-dnf">
      <div><h2 className="font-bold">{t('dnf.title')}</h2><p className="text-sm text-mute">{t('dnf.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <PlainInput type="yes_no" code="dnf-grouping" value={(v.grouping) ? 'true' : ''} onChange={(nv) => setF({ ...v, grouping: (nv === 'true') })} disabled={!can} extra={{ testid: "dnf-grouping" }} />
        {t('dnf.grouping')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <PlainInput type="yes_no" code="dnf-arabic-digits" value={(v.arabic_digits) ? 'true' : ''} onChange={(nv) => setF({ ...v, arabic_digits: (nv === 'true') })} disabled={!can} extra={{ testid: "dnf-arabic-digits" }} />
        {t('dnf.arabic_digits')}
      </label>
      <FieldErr errs={errs} path="/sections/dash_number_format/grouping" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="dnf-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="dnf-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="dnf-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dnf-dialog" title={t('dnf.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_number_format: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
