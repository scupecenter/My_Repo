import { QueryFallback } from '@/components/States';
import { useSettingsPageBar } from './SettingsShell';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DASH_PRINT_SEED, type UiDashPrint } from '@/api/dashPrint';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Alerts > Comment threads, second card (N-062, migration 1049): whether a resolved thread is shown collapsed and whether a comment list opens on the
 * open threads only. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_print). Display only.
 */
export function DashPrintSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiDashPrint | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the card keeps its own buttons
  const inShell = useSettingsPageBar({ id: 'dpr', dirty: f !== null, saveDisabled: false, enabled: can, saveTestId: 'dpr-save', onSave: () => setOpen(true), onDiscard: () => setF(null) });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dpr-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="dpr-loading" />;
  const saved = q.data.sections as unknown as { dash_print?: Partial<UiDashPrint> };
  const v: UiDashPrint = f ?? { ...DASH_PRINT_SEED, ...saved.dash_print };
  return (
    <section className="card space-y-3 p-4" data-testid="page-dpr">
      <div><h2 className="font-bold">{t('dpr.title')}</h2><p className="text-sm text-mute">{t('dpr.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="dpr-filter-header" checked={v.filter_header} onChange={(e) => setF({ ...v, filter_header: e.target.checked })} />
        {t('dpr.filter_header')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="dpr-card-csv" checked={v.card_csv} onChange={(e) => setF({ ...v, card_csv: e.target.checked })} />
        {t('dpr.card_csv')}
      </label>
      <FieldErr errs={errs} path="/sections/dash_print/filter_header" />
      {can ? (
        <div className="flex gap-2">
          {inShell ? null : <button type="button" className="btn btn-accent" data-testid="dpr-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>}
          {inShell ? null : <button type="button" className="btn" data-testid="dpr-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>}
        </div>
      ) : <p className="text-sm text-mute" data-testid="dpr-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dpr-dialog" title={t('dpr.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_print: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
