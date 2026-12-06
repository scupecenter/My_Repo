import { QueryFallback } from '@/components/States';
import { useSettingsPageBar } from './SettingsShell';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DASH_COMPARE_ALL_SEED, type UiDashCompareAll } from '@/api/dashCompareAll';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Dashboard, card (DB-P10, migration 1074): one Compare with period for all dashboard cards. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_compare_all). Display only.
 */
export function DashCompareAllSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiDashCompareAll | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the card keeps its own buttons
  const inShell = useSettingsPageBar({ id: 'dca', dirty: f !== null, saveDisabled: false, enabled: can, saveTestId: 'dca-save', onSave: () => setOpen(true), onDiscard: () => setF(null) });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dca-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="dca-loading" />;
  const saved = q.data.sections as unknown as { dash_compare_all?: Partial<UiDashCompareAll> };
  const v: UiDashCompareAll = f ?? { ...DASH_COMPARE_ALL_SEED, ...saved.dash_compare_all };
  return (
    <section className="card space-y-3 p-4" data-testid="page-dca">
      <div><h2 className="font-bold">{t('dca.title')}</h2><p className="text-sm text-mute">{t('dca.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="dca-all-cards" checked={v.all_cards} onChange={(e) => setF({ ...v, all_cards: e.target.checked })} />
        {t('dca.all_cards')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="dca-remember" checked={v.remember} onChange={(e) => setF({ ...v, remember: e.target.checked })} />
        {t('dca.remember')}
      </label>
      <FieldErr errs={errs} path="/sections/dash_compare_all/all_cards" />
      {can ? (
        <div className="flex gap-2">
          {inShell ? null : <button type="button" className="btn btn-accent" data-testid="dca-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>}
          {inShell ? null : <button type="button" className="btn" data-testid="dca-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>}
        </div>
      ) : <p className="text-sm text-mute" data-testid="dca-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dca-dialog" title={t('dca.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_compare_all: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
