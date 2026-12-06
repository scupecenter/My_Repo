import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DASH_EMPTY_STATE_SEED, type UiDashEmptyState } from '@/api/dashEmptyState';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Settings > Screens > Dashboard, card (DB-P13, migration 1072): how the dashboard shows a figure that is not available and an empty result. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_empty_state). Display only.
 */
export function DashEmptyStateSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiDashEmptyState | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="des-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { dash_empty_state?: Partial<UiDashEmptyState> };
  const v: UiDashEmptyState = f ?? { ...DASH_EMPTY_STATE_SEED, ...saved.dash_empty_state };
  return (
    <section className="card space-y-3 p-4" data-testid="page-des">
      <div><h2 className="font-bold">{t('des.title')}</h2><p className="text-sm text-mute">{t('des.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <PlainInput type="yes_no" code="des-na-label" value={(v.na_label) ? 'true' : ''} onChange={(nv) => setF({ ...v, na_label: (nv === 'true') })} disabled={!can} extra={{ testid: "des-na-label" }} />
        {t('des.na_label')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <PlainInput type="yes_no" code="des-empty-actions" value={(v.empty_actions) ? 'true' : ''} onChange={(nv) => setF({ ...v, empty_actions: (nv === 'true') })} disabled={!can} extra={{ testid: "des-empty-actions" }} />
        {t('des.empty_actions')}
      </label>
      <FieldErr errs={errs} path="/sections/dash_empty_state/na_label" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="des-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="des-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="des-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="des-dialog" title={t('des.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_empty_state: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
