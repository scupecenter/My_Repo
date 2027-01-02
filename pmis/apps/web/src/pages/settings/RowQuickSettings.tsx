import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { ROW_QUICK_SEED, type UiRowQuick } from '@/api/rowQuick';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Interface, extra card (LI-7, migration 1068): quick actions on a hovered row and key C for a new row. Saved with a reason, If-Match and an
 * audit row like the other interface features (ui.features, section row_quick). Display only: the actions and their rights are the ones the row already has.
 */
export function RowQuickSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiRowQuick | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="rqk-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { row_quick?: Partial<UiRowQuick> };
  const v: UiRowQuick = f ?? { ...ROW_QUICK_SEED, ...saved.row_quick };
  return (
    <section className="card space-y-3 p-4" data-testid="page-rqk">
      <div><h2 className="font-bold">{t('rqk.title')}</h2><p className="text-sm text-mute">{t('rqk.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="rqk-hover-actions" checked={v.hover_actions} onChange={(e) => setF({ ...v, hover_actions: e.target.checked })} />
        {t('rqk.hover_actions')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="rqk-add-key" checked={v.add_key} onChange={(e) => setF({ ...v, add_key: e.target.checked })}  {...fieldAria(errs, '/sections/row_quick/hover_actions')}/>
        {t('rqk.add_key')}
      </label>
      <FieldErr errs={errs} path="/sections/row_quick/hover_actions" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="rqk-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="rqk-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="rqk-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="rqk-dialog" title={t('rqk.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, row_quick: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
