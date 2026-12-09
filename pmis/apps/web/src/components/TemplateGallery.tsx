import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useRecordTemplateGallery, useSetRecordTemplateGallery, type GalleryEntry } from '@/api/recordTemplates';
import { useRegisterDefs } from '@/api/registers';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const blank = (): GalleryEntry => ({ code: '', title_en: '', title_ar: '', desc_en: '', desc_ar: '', register_key: '', record_type: null, data: {}, enabled: true });

/**
 * FT-40 (0.15.8074): the template gallery — shared starter record templates next to the personal ones. A card starts a new record of its register filled
 * with the entry's values (nothing is saved until the person submits; every right and rule of the normal create applies). Who may edit the setting manages
 * the entries here (reason, step-up, If-Match, audited); entries are switched off, never deleted from history.
 */
export function TemplateGallery() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const nav = useNavigate();
  const toast = useToast();
  const gallery = useRecordTemplateGallery();
  const defs = useRegisterDefs();
  const setGallery = useSetRecordTemplateGallery();
  const [editing, setEditing] = useState<GalleryEntry | null>(null);
  const [dataText, setDataText] = useState('');
  const [reason, setReason] = useState('');
  const openEditor = (e: GalleryEntry) => { setEditing({ ...e }); setDataText(JSON.stringify(e.data, null, 2)); };
  const nameOf = (e: GalleryEntry) => (lang === 'ar' && e.title_ar ? e.title_ar : e.title_en);
  const descOf = (e: GalleryEntry) => (lang === 'ar' && e.desc_ar ? e.desc_ar : e.desc_en);
  const regName = (key: string) => { const d = (defs.data ?? []).find((x) => x.register_key === key); return d ? ((lang === 'ar' && (d as { name_ar?: string | null }).name_ar) || d.name_en) : key; };
  if (!gallery.data || !defs.data) return <QueryFallback queries={[gallery, defs]} />;
  const g = gallery.data;
  const save = (entries: GalleryEntry[]) => {
    setGallery.mutate({ entries, reason, version: g.version }, {
      onSuccess: () => { toast(t('tplGallery.saved')); setEditing(null); setReason(''); },
      onError: () => toast(t('tplGallery.save_failed'), 'err'),
    });
  };
  const parsedData = (): Record<string, unknown> | null => {
    try { const d = JSON.parse(dataText); return d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : null; } catch { return null; }
  };
  return (
    <section aria-labelledby="tpl-gallery" className="mb-6">
      <h2 id="tpl-gallery" className="mb-2 text-lg font-bold">{t('tplGallery.title')}</h2>
      <p className="mb-3 text-sm text-mute" data-testid="tpl-gallery-note">{t('tplGallery.note')}</p>
      {!g.entries.length && <EmptyState testid="tpl-gallery-empty" title={t('tplGallery.empty')} />}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {g.entries.map((e) => (
          <div key={e.code} className={`card p-4 ${e.enabled ? '' : 'opacity-60'}`} data-testid={`tpl-gallery-${e.code}`}>
            <div className="mb-1 flex items-center gap-2">
              <b>{nameOf(e)}</b>
              <span className="chip bg-card2 text-mute">{regName(e.register_key)}</span>
              {!e.enabled && <span className="chip bg-lockBg text-lockInk" data-testid={`tpl-gallery-off-${e.code}`}>{t('tplGallery.off')}</span>}
            </div>
            {descOf(e) && <p className="mb-2 text-sm text-mute">{descOf(e)}</p>}
            <div className="flex flex-wrap gap-1">
              {e.enabled && <button className="btn btn-primary px-2 py-1 text-xs" data-testid={`tpl-gallery-use-${e.code}`} onClick={() => nav(`/registers/${e.register_key}?record=new&gallery=${e.code}`)}>{t('tplGallery.use')}</button>}
              {g.can_edit && <button className="btn px-2 py-1 text-xs" data-testid={`tpl-gallery-edit-${e.code}`} onClick={() => openEditor(e)}>{t('common.edit')}</button>}
              {g.can_edit && <button className="btn px-2 py-1 text-xs" data-testid={`tpl-gallery-toggle-${e.code}`} onClick={() => save(g.entries.map((x) => (x.code === e.code ? { ...x, enabled: !x.enabled } : x)))}>{e.enabled ? t('tplGallery.hide') : t('tplGallery.show')}</button>}
            </div>
          </div>
        ))}
        {g.can_edit && (
          <button className="card flex min-h-24 items-center justify-center gap-1 p-4 text-mute" data-testid="tpl-gallery-add" onClick={() => openEditor(blank())}><Plus size={16} />{t('tplGallery.add')}</button>
        )}
      </div>
      {editing && (
        <div className="card mt-4 space-y-2 p-4" data-testid="tpl-gallery-form">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">{t('tplGallery.f_code')}<input className="input mt-1" data-testid="tg-code" value={editing.code} disabled={g.entries.some((x) => x.code === editing.code)} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></label>
            <label className="text-sm">{t('tplGallery.f_register')}<select className="input mt-1" data-testid="tg-register" value={editing.register_key} onChange={(e) => setEditing({ ...editing, register_key: e.target.value })}><option value="">—</option>{(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{d.name_en}</option>)}</select></label>
            <label className="text-sm">{t('tplGallery.f_title_en')}<input className="input mt-1" data-testid="tg-title-en" value={editing.title_en} onChange={(e) => setEditing({ ...editing, title_en: e.target.value })} /></label>
            <label className="text-sm">{t('tplGallery.f_title_ar')}<input className="input mt-1" dir="rtl" data-testid="tg-title-ar" value={editing.title_ar} onChange={(e) => setEditing({ ...editing, title_ar: e.target.value })} /></label>
            <label className="text-sm">{t('tplGallery.f_desc_en')}<input className="input mt-1" data-testid="tg-desc-en" value={editing.desc_en} onChange={(e) => setEditing({ ...editing, desc_en: e.target.value })} /></label>
            <label className="text-sm">{t('tplGallery.f_desc_ar')}<input className="input mt-1" dir="rtl" data-testid="tg-desc-ar" value={editing.desc_ar} onChange={(e) => setEditing({ ...editing, desc_ar: e.target.value })} /></label>
            <label className="text-sm">{t('tplGallery.f_rtype')}<input className="input mt-1" data-testid="tg-rtype" value={editing.record_type ?? ''} onChange={(e) => setEditing({ ...editing, record_type: e.target.value || null })} /></label>
            <label className="flex items-end gap-2 text-sm"><input type="checkbox" className="h-4 w-4" data-testid="tg-enabled" checked={editing.enabled} onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })} />{t('tplGallery.f_enabled')}</label>
          </div>
          <label className="block text-sm">{t('tplGallery.f_data')}
            <textarea className="input mono mt-1 h-28 w-full" dir="ltr" data-testid="tg-data" value={dataText} onChange={(e) => setDataText(e.target.value)} />
          </label>
          <label className="block text-sm">{t('tplGallery.f_reason')}<input className="input mt-1" data-testid="tg-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex gap-2">
            <button className="btn btn-primary" data-testid="tg-save" disabled={setGallery.isPending || reason.trim().length < 3}
              onClick={() => {
                const d = parsedData();
                if (!d) { toast(t('tplGallery.bad_json'), 'err'); return; }
                const entry = { ...editing, data: d };
                const isNew = !g.entries.some((x) => x.code === editing.code);
                save(isNew ? [...g.entries, entry] : g.entries.map((x) => (x.code === editing.code ? entry : x)));
              }}>{t('tplGallery.save')}</button>
            {g.entries.some((x) => x.code === editing.code) && <button className="btn btn-danger" data-testid="tg-remove" onClick={() => save(g.entries.filter((x) => x.code !== editing.code))}>{t('tplGallery.remove')}</button>}
            <button className="btn" data-testid="tg-cancel" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
    </section>
  );
}
