import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { HSE_HUB_SEED, HSE_KEY_CARDS, HSE_WIDGETS, type UiHseHub } from '@/api/hseHub';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > HSE and quality hub: which cards the hub of a company shows and which register keys the count cards read. Saved with a
 * reason, If-Match and an audit row, like the other interface features (ui.features, section hse_hub). Display only: it never changes who may read a record.
 */
export function HseHubSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiHseHub | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="hss-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { hse_hub?: Partial<UiHseHub> };
  const base: UiHseHub = { widgets: { ...HSE_HUB_SEED.widgets, ...saved.hse_hub?.widgets }, keys: { ...HSE_HUB_SEED.keys, ...saved.hse_hub?.keys }, fail_warn_pct: saved.hse_hub?.fail_warn_pct ?? HSE_HUB_SEED.fail_warn_pct };
  const v = f ?? base;
  const setKeys = (c: (typeof HSE_KEY_CARDS)[number], raw: string) => {
    setText({ ...text, [c]: raw });
    setF({ ...v, keys: { ...v.keys, [c]: raw.split(',').map((x) => x.trim()).filter(Boolean) } });
  };
  return (
    <div className="space-y-4" data-testid="page-hss">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('hss.widgets_title')}</h2><p className="text-sm text-mute">{t('hss.widgets_note')}</p></div>
        {HSE_WIDGETS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid={`hss-widget-${k}`} checked={v.widgets[k]} onChange={(e) => setF({ ...v, widgets: { ...v.widgets, [k]: e.target.checked } })} />
            {t(`hseh.w_${k}`)}
          </label>
        ))}
      </section>
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('hss.keys_title')}</h2><p className="text-sm text-mute">{t('hss.keys_note')}</p></div>
        {HSE_KEY_CARDS.map((c) => (
          <label key={c} className="block text-sm">
            <span className="font-semibold">{t(`hss.keys_${c}`)}</span>
            <input className="input mt-1 w-full max-w-md" disabled={!can} dir="ltr" data-testid={`hss-keys-${c}`} value={text[c] ?? v.keys[c].join(', ')} onChange={(e) => setKeys(c, e.target.value)} />
            <FieldErr errs={errs} path={`/sections/hse_hub/keys/${c}`} />
          </label>
        ))}
      </section>
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('hss.warn_title')}</h2><p className="text-sm text-mute">{t('hss.warn_note')}</p></div>
        <label className="block text-sm">
          <input className="input w-28" type="number" min={0} max={100} step={1} disabled={!can} data-testid="hss-warn" value={v.fail_warn_pct} onChange={(e) => setF({ ...v, fail_warn_pct: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })} />
          <FieldErr errs={errs} path="/sections/hse_hub/fail_warn_pct" />
        </label>
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="hss-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="hss-discard" disabled={!f} onClick={() => { setF(null); setText({}); }}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="hss-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="hss-dialog" title={t('hss.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, hse_hub: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setText({}); } })} />
      )}
    </div>
  );
}
