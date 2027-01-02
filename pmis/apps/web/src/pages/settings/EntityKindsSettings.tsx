import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEntityKinds, useSaveEntityKind, type EntityKind } from '@/api/entityKinds';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { StandardTable } from '@/components/StandardTable';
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
  if (!q.data) return <section className="card p-4" data-testid="entity-kinds"><QueryFallback queries={[q]} testid="entity-kinds-loading" /></section>;
  const open = (k: EntityKind) => { setEdit(k); setEn(k.name_en); setAr(k.name_ar ?? ''); setActive(k.is_active); setOrder(String(k.sort_order)); save.reset(); };
  const n = Number(order);
  const valid = en.trim().length >= 2 && Number.isInteger(n) && n >= 0 && n <= 99999;
  return (
    <section className="space-y-3" data-testid="entity-kinds">
      <div><h2 className="font-bold">{t('settings.ek_title')}</h2><p className="text-sm text-mute">{t('settings.ek_note')}</p></div>
      <StandardTable screen="settings-entity-kinds" testid="ek-table" exportName="entity-kinds" rows={q.data}
        rowId={(k) => k.kind} rowTestId={(k) => `ek-row-${k.kind}`}
        cols={[
          { id: 'kind', label: t('settings.ek_kind'), w: 180, cell: (k) => <span className="mono">{k.kind}</span>, text: (k) => k.kind },
          { id: 'name', label: t('settings.ek_name'), w: 220, cell: (k) => (i18n.language === 'ar' && k.name_ar) || k.name_en, text: (k) => `${k.name_en} ${k.name_ar ?? ''}` },
          { id: 'module', label: t('settings.ek_module'), w: 160, cell: (k) => <span className="mono">{k.module_key}</span>, text: (k) => k.module_key },
          { id: 'related', label: t('settings.ek_related'), w: 120, cell: (k) => (k.has_related ? t('common.yes') : t('common.no')), text: (k) => (k.has_related ? t('common.yes') : t('common.no')) },
          { id: 'state', label: t('settings.ek_state'), w: 120, cell: (k) => (k.is_active ? t('settings.ek_active') : t('settings.ek_hidden')), text: (k) => (k.is_active ? t('settings.ek_active') : t('settings.ek_hidden')) },
          { id: 'edit', label: '', w: 90, action: true, cell: (k) => <button type="button" className="btn" data-testid={`ek-edit-${k.kind}`} onClick={() => open(k)}>{t('common.edit')}</button>, text: () => '' },
        ]} />
      <FormDialog open={!!edit} onClose={() => setEdit(null)} title={t('settings.ek_edit', { kind: edit?.kind ?? '' })} testid="ek-dialog" busy={save.isPending} disabled={!valid}
        error={save.isError ? errText(save.error, t) : null}
        onSubmit={(reason) => edit && save.mutate({ kind: edit.kind, version: edit.version, reason, name_en: en.trim(), name_ar: ar.trim() || null, is_active: active, sort_order: n },
          { onSuccess: () => { setEdit(null); toast(t('settings.ek_saved')); } })}>
        <label className="block text-sm font-semibold">{t('settings.ek_name_en')}<input className="input mt-1 w-full" data-testid="ek-name-en" value={en} onChange={(e) => setEn(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.ek_name_ar')}<input className="input mt-1 w-full" dir="rtl" data-testid="ek-name-ar" value={ar} onChange={(e) => setAr(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.ek_order')}<input type="number" min={0} max={99999} className="input mt-1 w-32" data-testid="ek-order" value={order} onChange={(e) => setOrder(e.target.value)} /></label>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ek-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('settings.ek_active')}</label>
      </FormDialog>
    </section>
  );
}
