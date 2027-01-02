import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { NAV_COUNTS_SEED, type UiNavCounts } from '@/api/navCounts';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Interface, card: the "new since your last visit" counters on the register menu items (0.15.1459, migration 1459). Saved with a reason,
 * If-Match and an audit row like the other interface features (ui.features, section nav_counts). Default off. Display only.
 */
export function NavCountsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiNavCounts | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="nc-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { nav_counts?: Partial<UiNavCounts> };
  const v: UiNavCounts = f ?? { ...NAV_COUNTS_SEED, ...saved.nav_counts };
  return (
    <section className="card space-y-3 p-4" data-testid="page-nav-counts">
      <div><h2 className="font-bold">{t('ui.nc_title')}</h2><p className="text-sm text-mute">{t('ui.nc_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="nc-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
        {t('ui.nc_enabled')}
      </label>
      <FieldErr errs={errs} path="/sections/nav_counts/enabled" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="nc-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="nc-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="nc-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="nc-dialog" title={t('ui.nc_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, nav_counts: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
