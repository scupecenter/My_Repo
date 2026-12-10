import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { CONTRACTOR_HUB_SEED, CONTRACTOR_KEY_CARDS, CONTRACTOR_WIDGETS, type UiContractorHub } from '@/api/contractorHub';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > Contractor hub: which cards the hub of a company shows and which register keys the count cards read. Saved with a
 * reason, If-Match and an audit row, like the other interface features (ui.features, section contractor_hub). Display only: it never changes who may read a record.
 */
export function ContractorHubSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiContractorHub | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="chs-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { contractor_hub?: Partial<UiContractorHub> };
  const base: UiContractorHub = { widgets: { ...CONTRACTOR_HUB_SEED.widgets, ...saved.contractor_hub?.widgets }, keys: { ...CONTRACTOR_HUB_SEED.keys, ...saved.contractor_hub?.keys } };
  const v = f ?? base;
  const setKeys = (c: (typeof CONTRACTOR_KEY_CARDS)[number], raw: string) => {
    setText({ ...text, [c]: raw });
    setF({ ...v, keys: { ...v.keys, [c]: raw.split(',').map((x) => x.trim()).filter(Boolean) } });
  };
  return (
    <div className="space-y-4" data-testid="page-chs">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('chs.widgets_title')}</h2><p className="text-sm text-mute">{t('chs.widgets_note')}</p></div>
        {CONTRACTOR_WIDGETS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid={`chs-widget-${k}`} checked={v.widgets[k]} onChange={(e) => setF({ ...v, widgets: { ...v.widgets, [k]: e.target.checked } })} />
            {t(`chub.w_${k}`)}
          </label>
        ))}
      </section>
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('chs.keys_title')}</h2><p className="text-sm text-mute">{t('chs.keys_note')}</p></div>
        {CONTRACTOR_KEY_CARDS.map((c) => (
          <label key={c} className="block text-sm">
            <span className="font-semibold">{t(`chs.keys_${c}`)}</span>
            <input className="input mt-1 w-full max-w-md" disabled={!can} dir="ltr" data-testid={`chs-keys-${c}`} value={text[c] ?? v.keys[c].join(', ')} onChange={(e) => setKeys(c, e.target.value)} />
            <FieldErr errs={errs} path={`/sections/contractor_hub/keys/${c}`} />
          </label>
        ))}
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="chs-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="chs-discard" disabled={!f} onClick={() => { setF(null); setText({}); }}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="chs-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="chs-dialog" title={t('chs.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, contractor_hub: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setText({}); } })} />
      )}
    </div>
  );
}
