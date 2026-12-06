import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > Interface, shift handover card (N-138, migration 2830): the on/off switch for the
 * shift handover log on sites (default off), whether submitting a note notifies the next shift, and whether readers confirm
 * they read it. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section
 * shift_handover). The site tab and the API honour the same flags.
 */
export function ShiftHandoverSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiFeatures['shift_handover'] | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="shs-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { shift_handover?: Partial<UiFeatures['shift_handover']> };
  const seed = UI_FEATURES_SEED.shift_handover;
  const sv = saved.shift_handover;
  const v: UiFeatures['shift_handover'] = f ?? {
    enabled: sv?.enabled ?? seed.enabled,
    notify_on_submit: sv?.notify_on_submit ?? seed.notify_on_submit,
    require_confirm: sv?.require_confirm ?? seed.require_confirm,
  };
  return (
    <section className="card space-y-3 p-4" data-testid="page-shs">
      <div><h2 className="font-bold">{t('sh.set_title')}</h2><p className="text-sm text-mute">{t('sh.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="shs-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
        {t('sh.set_enabled')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can || !v.enabled} data-testid="shs-notify" checked={v.notify_on_submit} onChange={(e) => setF({ ...v, notify_on_submit: e.target.checked })} />
        {t('sh.set_notify')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can || !v.enabled} data-testid="shs-require" checked={v.require_confirm} onChange={(e) => setF({ ...v, require_confirm: e.target.checked })} />
        {t('sh.set_require')}
      </label>
      <FieldErr errs={errs} path="/sections/shift_handover/enabled" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="shs-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="shs-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="shs-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="shs-dialog" title={t('sh.set_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, shift_handover: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
