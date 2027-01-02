import { DASH_DEFAULT_FILTER_SEED } from '@/api/dashDefaultFilter';
import { DashSwitchSettings } from './DashSwitchSettings';
import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DASH_DEFAULT_FILTER_SEED, type UiDashDefaultFilter } from '@/api/dashDefaultFilter';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Dashboard, card (DB-P9, migration 1073): a default filter per user on the dashboard. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_default_filter). Display only.
 */
export function DashDefaultFilterSettings() {
  return (
    <DashSwitchSettings
      prefix="ddf"
      section="dash_default_filter"
      seed={DASH_DEFAULT_FILTER_SEED}
      fields={[{ key: 'enabled', testidSuffix: 'enabled' }, { key: 'banner', testidSuffix: 'banner' }]}
    />
    <section className="card space-y-3 p-4" data-testid="page-ddf">
      <div><h2 className="font-bold">{t('ddf.title')}</h2><p className="text-sm text-mute">{t('ddf.note')}</p></div>
      <SwitchRow label={t('ddf.enabled')} checked={v.enabled} disabled={!can} testid="ddf-enabled" def={DASH_DEFAULT_FILTER_SEED.enabled} onChange={(on) => setF({ ...v, enabled: on })} />
      <SwitchRow label={t('ddf.banner')} checked={v.banner} disabled={!can} testid="ddf-banner" def={DASH_DEFAULT_FILTER_SEED.banner} onChange={(on) => setF({ ...v, banner: on })} />
      <FieldErr errs={errs} path="/sections/dash_default_filter/enabled" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="ddf-save" data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="ddf-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="ddf-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_default_filter: v } as never, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ddf-dialog" title={t('ddf.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_default_filter: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
