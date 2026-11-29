import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLinkTypes, useSaveLinkType, type LinkType } from '@/api/linkTypes';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Registers > Link types (FR-2, contract 0.15.922): the kinds of link kept in the one link store. Names (EN and AR), the active flag and the order
 * are edited here; the kinds at both ends and where a link comes from are code. A type is hidden (inactive), never deleted. System Admin or an all-regions
 * delegate of admin.settings; a reason and If-Match; audited by the server.
 */
export function LinkTypesSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useLinkTypes();
  const save = useSaveLinkType();
  const [edit, setEdit] = useState<LinkType | null>(null);
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [active, setActive] = useState(true);
  const [order, setOrder] = useState('0');
  const [bSelf, setBSelf] = useState(true);
  const [bDup, setBDup] = useState(true);
  const [bLoop, setBLoop] = useState(false);
  const [wSrc, setWSrc] = useState(true);
  if (!q.data) return <section className="card p-4" data-testid="link-types"><QueryFallback queries={[q]} testid="link-types-loading" /></section>;
  const open = (k: LinkType) => { setEdit(k); setEn(k.name_en); setAr(k.name_ar ?? ''); setActive(k.is_active); setOrder(String(k.sort_order)); setBSelf(k.block_self); setBDup(k.block_duplicate); setBLoop(k.block_loop); setWSrc(k.warn_task_source); save.reset(); };
  const n = Number(order);
  const valid = en.trim().length >= 2 && Number.isInteger(n) && n >= 0 && n <= 99999;
  return (
    <section className="space-y-3" data-testid="link-types">
      <div><h2 className="font-bold">{t('settings.lt_title')}</h2><p className="text-sm text-mute">{t('settings.lt_note')}</p></div>
      <table className="w-full text-sm">
        <thead><tr className="text-start text-mute"><th className="px-2 py-1 text-start">{t('settings.lt_code')}</th><th className="px-2 py-1 text-start">{t('settings.lt_name')}</th><th className="px-2 py-1 text-start">{t('settings.lt_from')}</th><th className="px-2 py-1 text-start">{t('settings.lt_count')}</th><th className="px-2 py-1 text-start">{t('settings.lt_state')}</th><th /></tr></thead>
        <tbody>
          {q.data.map((k) => (
            <tr key={k.code} className="border-t border-line" data-testid={`lt-row-${k.code}`}>
              <td className="mono px-2 py-1">{k.code}</td>
              <td className="px-2 py-1">{(i18n.language === 'ar' && k.name_ar) || k.name_en}</td>
              <td className="mono px-2 py-1">{k.from_kind} → {k.to_kind}</td>
              <td className="px-2 py-1">{k.link_count}</td>
              <td className="px-2 py-1">{k.is_active ? t('settings.lt_active') : t('settings.lt_hidden')}</td>
              <td className="px-2 py-1 text-end"><button type="button" className="btn" data-testid={`lt-edit-${k.code}`} onClick={() => open(k)}>{t('common.edit')}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <FormDialog open={!!edit} onClose={() => setEdit(null)} title={t('settings.lt_edit', { code: edit?.code ?? '' })} testid="lt-dialog" busy={save.isPending} disabled={!valid}
        error={save.isError ? errText(save.error, t) : null}
        onSubmit={(reason) => edit && save.mutate({ code: edit.code, version: edit.version, reason, name_en: en.trim(), name_ar: ar.trim() || null, is_active: active, sort_order: n, block_self: bSelf, block_duplicate: bDup, block_loop: bLoop, warn_task_source: wSrc },
          { onSuccess: () => { setEdit(null); toast(t('settings.lt_saved')); } })}>
        <label className="block text-sm font-semibold">{t('settings.lt_name_en')}<input className="input mt-1 w-full" data-testid="lt-name-en" value={en} onChange={(e) => setEn(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.lt_name_ar')}<input className="input mt-1 w-full" dir="rtl" data-testid="lt-name-ar" value={ar} onChange={(e) => setAr(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.lt_order')}<input type="number" min={0} max={99999} className="input mt-1 w-32" data-testid="lt-order" value={order} onChange={(e) => setOrder(e.target.value)} /></label>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="lt-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('settings.lt_active')}</label>
        <fieldset className="mt-3 space-y-1" data-testid="lt-guards">
          <legend className="text-sm font-semibold">{t('settings.lt_guards')}</legend>
          <p className="text-xs text-mute">{t('settings.lt_guards_note')}</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="lt-block-self" checked={bSelf} onChange={(e) => setBSelf(e.target.checked)} />{t('settings.lt_block_self')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="lt-block-dup" checked={bDup} onChange={(e) => setBDup(e.target.checked)} />{t('settings.lt_block_dup')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="lt-block-loop" checked={bLoop} onChange={(e) => setBLoop(e.target.checked)} />{t('settings.lt_block_loop')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="lt-warn-source" checked={wSrc} onChange={(e) => setWSrc(e.target.checked)} />{t('settings.lt_warn_source')}</label>
        </fieldset>
      </FormDialog>
    </section>
  );
}
