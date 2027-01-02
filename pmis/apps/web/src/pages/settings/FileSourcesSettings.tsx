import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFileSources, useSaveFileSource, type FileSource } from '@/api/fileSources';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { StandardTable } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';

/**
 * Settings > Registers > File sources (FR-4, contract 0.15.923): the tables that own stored files (document files, snag photos, company documents). Names (EN
 * and AR), the active flag and the order are edited here; the table, the columns and the module are code. A source is hidden (inactive), never deleted.
 * System Admin or an all-regions delegate of admin.settings; a reason and If-Match; audited by the server.
 */
export function FileSourcesSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useFileSources();
  const save = useSaveFileSource();
  const [edit, setEdit] = useState<FileSource | null>(null);
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [active, setActive] = useState(true);
  const [order, setOrder] = useState('0');
  if (!q.data) return <section className="card p-4" data-testid="file-sources"><QueryFallback queries={[q]} testid="file-sources-loading" /></section>;
  const open = (k: FileSource) => { setEdit(k); setEn(k.name_en); setAr(k.name_ar ?? ''); setActive(k.is_active); setOrder(String(k.sort_order)); save.reset(); };
  const n = Number(order);
  const valid = en.trim().length >= 2 && Number.isInteger(n) && n >= 0 && n <= 99999;
  return (
    <section className="space-y-3" data-testid="file-sources">
      <div><h2 className="font-bold">{t('settings.fs_title')}</h2><p className="text-sm text-mute">{t('settings.fs_note')}</p></div>
      <StandardTable screen="settings-file-sources" testid="fs-table" exportName="file-sources" rows={q.data}
        rowId={(k) => k.source} rowTestId={(k) => `fs-row-${k.source}`}
        cols={[
          { id: 'source', label: t('settings.fs_source'), w: 200, cell: (k) => <span className="mono">{k.source}</span>, text: (k) => k.source },
          { id: 'name', label: t('settings.fs_name'), w: 220, cell: (k) => (i18n.language === 'ar' && k.name_ar) || k.name_en, text: (k) => `${k.name_en} ${k.name_ar ?? ''}` },
          { id: 'owner', label: t('settings.fs_owner'), w: 160, cell: (k) => <span className="mono">{k.owner_kind}</span>, text: (k) => k.owner_kind },
          { id: 'module', label: t('settings.fs_module'), w: 160, cell: (k) => k.module_key, text: (k) => k.module_key },
          { id: 'state', label: t('settings.fs_state'), w: 120, cell: (k) => (k.is_active ? t('settings.fs_active') : t('settings.fs_hidden')), text: (k) => (k.is_active ? t('settings.fs_active') : t('settings.fs_hidden')) },
          { id: 'edit', label: '', w: 90, action: true, cell: (k) => <button type="button" className="btn" data-testid={`fs-edit-${k.source}`} onClick={() => open(k)}>{t('common.edit')}</button>, text: () => '' },
        ]} />
      <FormDialog open={!!edit} onClose={() => setEdit(null)} title={t('settings.fs_edit', { source: edit?.source ?? '' })} testid="fs-dialog" busy={save.isPending} disabled={!valid}
        error={save.isError ? errText(save.error, t) : null}
        onSubmit={(reason) => edit && save.mutate({ source: edit.source, version: edit.version, reason, name_en: en.trim(), name_ar: ar.trim() || null, is_active: active, sort_order: n },
          { onSuccess: () => { setEdit(null); toast(t('settings.fs_saved')); } })}>
        <label className="block text-sm font-semibold">{t('settings.fs_name_en')}<input className="input mt-1 w-full" data-testid="fs-name-en" value={en} onChange={(e) => setEn(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.fs_name_ar')}<input className="input mt-1 w-full" dir="rtl" data-testid="fs-name-ar" value={ar} onChange={(e) => setAr(e.target.value)} /></label>
        <label className="mt-2 block text-sm font-semibold">{t('settings.fs_order')}<input type="number" min={0} max={99999} className="input mt-1 w-32" data-testid="fs-order" value={order} onChange={(e) => setOrder(e.target.value)} /></label>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="fs-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('settings.fs_active')}</label>
      </FormDialog>
    </section>
  );
}
