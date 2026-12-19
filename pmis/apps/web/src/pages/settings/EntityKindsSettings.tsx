import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEntityKinds, useSaveEntityKind, type EntityKind } from '@/api/entityKinds';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Registers > Entity kinds (FR-1, contract 0.15.921): the one catalogue of the kinds of record that links, watches, labels and the related panel
 * point at. Names (EN and AR), the active flag and the order are edited here; the table, the expressions and the permission module are code. A kind is hidden
 * (inactive), never deleted. System Admin or an all-regions delegate of admin.settings; a reason and If-Match; audited by the server.
 */
export function EntityKindsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useEntityKinds();
  const save = useSaveEntityKind();
  const [edit, setEdit] = useState<EntityKind | null>(null);
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [active, setActive] = useState(true);
  const [order, setOrder] = useState('0');
  const [closed, setClosed] = useState('');
  if (!q.data) return <section className="card p-4" data-testid="entity-kinds"><QueryFallback queries={[q]} testid="entity-kinds-loading" /></section>;
  const open = (k: EntityKind) => { setEdit(k); setEn(k.name_en); setAr(k.name_ar ?? ''); setActive(k.is_active); setOrder(String(k.sort_order)); setClosed(k.closed_states.join(', ')); save.reset(); };
  const closedList = closed.split(/[\s,]+/).filter(Boolean);
  const n = Number(order);
  const valid = en.trim().length >= 2 && Number.isInteger(n) && n >= 0 && n <= 99999 && closedList.length <= 30 && closedList.every((c) => /^[a-z][a-z0-9_]{1,40}$/.test(c));
  return (
    <section className="space-y-3" data-testid="entity-kinds">
      <div><h2 className="font-bold">{t('settings.ek_title')}</h2><p className="text-sm text-mute">{t('settings.ek_note')}</p></div>
      <table className="w-full text-sm">
        <thead><tr className="text-start text-mute"><th className="px-2 py-1 text-start">{t('settings.ek_kind')}</th><th className="px-2 py-1 text-start">{t('settings.ek_name')}</th><th className="px-2 py-1 text-start">{t('settings.ek_module')}</th><th className="px-2 py-1 text-start">{t('settings.ek_related')}</th><th className="px-2 py-1 text-start">{t('settings.ek_state')}</th><th /></tr></thead>
        <tbody>
          {q.data.map((k) => (
            <tr key={k.kind} className="border-t border-line" data-testid={`ek-row-${k.kind}`}>
              <td className="mono px-2 py-1">{k.kind}</td>
              <td className="px-2 py-1">{(i18n.language === 'ar' && k.name_ar) || k.name_en}</td>
              <td className="mono px-2 py-1">{k.module_key}</td>
              <td className="px-2 py-1">{k.has_related ? t('common.yes') : t('common.no')}</td>
              <td className="px-2 py-1">{k.is_active ? t('settings.ek_active') : t('settings.ek_hidden')}</td>
              <td className="px-2 py-1 text-end"><button type="button" className="btn" data-testid={`ek-edit-${k.kind}`} onClick={() => open(k)}>{t('common.edit')}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <FormDialog open={!!edit} onClose={() => setEdit(null)} title={t('settings.ek_edit', { kind: edit?.kind ?? '' })} testid="ek-dialog" busy={save.isPending} disabled={!valid}
        error={save.isError ? errText(save.error, t) : null}
        onSubmit={(reason) => edit && save.mutate({ kind: edit.kind, version: edit.version, reason, name_en: en.trim(), name_ar: ar.trim() || null, is_active: active, sort_order: n, closed_states: closedList },
          { onSuccess: () => { setEdit(null); toast(t('settings.ek_saved')); } })}>
        <label className="block text-sm font-semibold">{t('settings.ek_name_en')}<input className="input mt-1 w-full" data-testid="ek-name-en" value={en} onChange={(e) => setEn(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.ek_name_ar')}<input className="input mt-1 w-full" dir="rtl" data-testid="ek-name-ar" value={ar} onChange={(e) => setAr(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.ek_order')}<input type="number" min={0} max={99999} className="input mt-1 w-32" data-testid="ek-order" value={order} onChange={(e) => setOrder(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.ek_closed')}<input className="input mt-1 w-full" data-testid="ek-closed" value={closed} onChange={(e) => setClosed(e.target.value)} /><span className="block text-xs font-normal text-mute">{t('settings.ek_closed_note')}</span></label>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ek-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('settings.ek_active')}</label>
      </FormDialog>
    </section>
  );
}
