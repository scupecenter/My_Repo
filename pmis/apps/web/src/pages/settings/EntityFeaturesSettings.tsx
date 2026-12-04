import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEntityFeatures, useSaveEntityFeature, type EntityFeature } from '@/api/entityFeatures';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Registers > Entity features (FR-5, contract 0.15.924): which features (comments, follows, labels) each kind of record has. Names (EN
 * and AR), the active flag and the order are edited here; the kind, the feature and the storage table are code. A row is hidden (inactive), never deleted.
 * System Admin or an all-regions delegate of admin.settings; a reason and If-Match; audited by the server.
 */
export function EntityFeaturesSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useEntityFeatures();
  const save = useSaveEntityFeature();
  const [edit, setEdit] = useState<EntityFeature | null>(null);
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [active, setActive] = useState(true);
  const [order, setOrder] = useState('0');
  if (!q.data) return <section className="card p-4" data-testid="entity-features"><QueryFallback queries={[q]} testid="entity-features-loading" /></section>;
  const open = (k: EntityFeature) => { setEdit(k); setEn(k.name_en); setAr(k.name_ar ?? ''); setActive(k.is_active); setOrder(String(k.sort_order)); save.reset(); };
  const n = Number(order);
  const valid = en.trim().length >= 2 && Number.isInteger(n) && n >= 0 && n <= 99999;
  return (
    <section className="space-y-3" data-testid="entity-features">
      <div><h2 className="font-bold">{t('settings.ef_title')}</h2><p className="text-sm text-mute">{t('settings.ef_note')}</p></div>
      <table className="w-full text-sm">
        <thead><tr className="text-start text-mute"><th className="px-2 py-1 text-start">{t('settings.ef_code')}</th><th className="px-2 py-1 text-start">{t('settings.ef_name')}</th><th className="px-2 py-1 text-start">{t('settings.ef_owner')}</th><th className="px-2 py-1 text-start">{t('settings.ef_module')}</th><th className="px-2 py-1 text-start">{t('settings.ef_state')}</th><th /></tr></thead>
        <tbody>
          {q.data.map((k) => (
            <tr key={k.code} className="border-t border-line" data-testid={`ef-row-${k.code}`}>
              <td className="mono px-2 py-1">{k.code}</td>
              <td className="px-2 py-1">{(i18n.language === 'ar' && k.name_ar) || k.name_en}</td>
              <td className="mono px-2 py-1">{k.kind} / {k.feature}</td>
              <td className="px-2 py-1">{k.module_key}</td>
              <td className="px-2 py-1">{k.is_active ? t('settings.ef_active') : t('settings.ef_hidden')}</td>
              <td className="px-2 py-1 text-end"><button type="button" className="btn" data-testid={`ef-edit-${k.code}`} onClick={() => open(k)}>{t('common.edit')}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <FormDialog open={!!edit} onClose={() => setEdit(null)} title={t('settings.ef_edit', { code: edit?.code ?? '' })} testid="ef-dialog" busy={save.isPending} disabled={!valid}
        error={save.isError ? errText(save.error, t) : null}
        onSubmit={(reason) => edit && save.mutate({ code: edit.code, version: edit.version, reason, name_en: en.trim(), name_ar: ar.trim() || null, is_active: active, sort_order: n },
          { onSuccess: () => { setEdit(null); toast(t('settings.ef_saved')); } })}>
        {edit?.feature === 'locks' && <p className="mb-2 text-sm text-mute" data-testid="ef-locks-note">{t('settings.ef_locks_note')}</p>}
        <label className="block text-sm font-semibold">{t('settings.ef_name_en')}<input className="input mt-1 w-full" data-testid="ef-name-en" value={en} onChange={(e) => setEn(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.ef_name_ar')}<input className="input mt-1 w-full" dir="rtl" data-testid="ef-name-ar" value={ar} onChange={(e) => setAr(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.ef_order')}<input type="number" min={0} max={99999} className="input mt-1 w-32" data-testid="ef-order" value={order} onChange={(e) => setOrder(e.target.value)} /></label>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ef-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('settings.ef_active')}</label>
      </FormDialog>
    </section>
  );
}
