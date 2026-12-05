import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { IMPORT_WIZARD_SEED, type UiImportWizard } from '@/api/importWizard';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';

const KEYS = ['auto_map', 'cleanup', 'match_lists'] as const;

/**
 * Administration > Settings > Data > Import wizard (FR-16): the three kinds of proposal the wizard makes for a register file, each off by default.
 * Saved with a reason, If-Match and an audit row, like the other interface features (ui.features, section import_wizard).
 */
export function ImportWizardSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiImportWizard | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="iws-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const saved = q.data.sections as Partial<UiFeatures>;
  const v: UiImportWizard = f ?? { ...IMPORT_WIZARD_SEED, ...saved.import_wizard };
  return (
    <div className="space-y-4" data-testid="page-iws">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('iws.title')}</h2><p className="text-sm text-mute">{t('iws.note')}</p></div>
        {KEYS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid={`iws-${k}`} checked={v[k] === true} onChange={(e) => setF({ ...v, [k]: e.target.checked })} />
            {t(`iws.${k}`)}
          </label>
        ))}
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="iws-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="iws-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="iws-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="iws-dialog" title={t('iws.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, import_wizard: v }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
