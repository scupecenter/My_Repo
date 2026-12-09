import { BookOpenText, EyeOff, History, Pencil, Plus, X } from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCreateWikiPage, useHideWikiPage, useUpdateWikiPage, useWikiPage, useWikiPages, useWikiSettings } from '@/api/wiki';
import type { WikiPage } from '@/api/types';
import { errText } from '@/components/FormDialog';
import { SitePicker } from '@/components/RegisterFields';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fmtDateTime } from '@/lib/time';

type SiteChip = { id: string; code: string };

/** The text of a page: a line that starts with # is a heading, a line that starts with - is a bullet, anything else is a paragraph. Plain text only; nothing is run or fetched. */
export function PageBody({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1 text-sm" data-testid="wiki-body" dir="auto">
      {lines.map((l, i) => {
        if (/^#{1,3}\s/.test(l)) return <h3 key={i} className="mt-2 font-bold">{l.replace(/^#{1,3}\s+/, '')}</h3>;
        if (/^[-*]\s/.test(l)) return <p key={i} className="ps-4 before:me-2 before:content-['•']">{l.replace(/^[-*]\s+/, '')}</p>;
        return l.trim() ? <p key={i}>{l}</p> : <Fragment key={i} />;
      })}
    </div>
  );
}

/**
 * Pages (N-096, C-098; migration 8042, contract 0.15.8042): SOPs, site rules and method statements, each linked to the sites it is about. Everyone signed in reads and searches;
 * whoever may edit documents writes. Hiding never deletes, and every save keeps the earlier text (History). A System Admin switches it in Settings > Documents > Pages.
 */
export function Pages() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const { id } = useParams();
  const cfg = useWikiSettings();
  const [q, setQ] = useState('');
  const [site, setSite] = useState<SiteChip | null>(null);
  const [editing, setEditing] = useState<'new' | 'edit' | null>(null);
  const list = useWikiPages(q, site?.id ?? null);
  const page = useWikiPage(id);
  const hide = useHideWikiPage();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const canWrite = !!cfg.data?.can_write && cfg.data.enabled;
  const open = (p: string | null) => { setEditing(null); nav(p ? `/library/pages/${p}` : '/library/pages'); };
  return (
    <div className="space-y-3 p-4" data-testid="page-wiki">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="flex items-center gap-2 text-lg font-bold"><BookOpenText size={18} aria-hidden />{t('wiki.title')}</h1>
        {canWrite && <button className="btn btn-accent ms-auto" data-testid="wiki-new" onClick={() => { setEditing('new'); nav('/library/pages'); }}><Plus size={14} aria-hidden />{t('wiki.new')}</button>}
      </header>
      {cfg.data && !cfg.data.enabled && <p className="card p-2 text-sm text-mute" data-testid="wiki-off">{t('wiki.off')}</p>}
      <div className="grid gap-3 md:grid-cols-[18rem_1fr]">
        <aside className="card space-y-2 p-2" data-testid="wiki-side">
          <input className="input" data-testid="wiki-search" aria-label={t('wiki.search')} placeholder={t('wiki.search')} value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
          <div className="text-xs text-mute">{t('wiki.site_filter')}</div>
          {site
            ? <span className="flex items-center gap-2 text-sm" data-testid="wiki-filter-site"><b className="mono">{site.code}</b>
                <Tip text={t('common.clear')}><button type="button" className="btn px-1 py-0.5" aria-label={t('common.clear')} data-testid="wiki-filter-clear" onClick={() => setSite(null)}><X size={12} aria-hidden /></button></Tip></span>
            : <SitePicker value={null} onChange={(s) => s && setSite({ id: s.id, code: s.code })} />}
          <QueryFallback queries={[list]} testid="wiki-list-loading" />
          <ul className="space-y-0.5" data-testid="wiki-list">
            {(list.data ?? []).map((p) => (
              <li key={p.id}>
                <Link to={`/library/pages/${p.id}`} data-testid={`wiki-item-${p.id}`} aria-current={p.id === id ? 'page' : undefined}
                  className={`block rounded px-2 py-1 text-sm hover:bg-hover ${p.id === id ? 'bg-hover font-semibold' : ''}`}>{p.title}</Link>
              </li>
            ))}
            {list.isSuccess && !list.data.length && <li className="p-2 text-sm text-mute" data-testid="wiki-empty">{t('wiki.empty')}</li>}
          </ul>
        </aside>
        <main className="card p-3" data-testid="wiki-main">
          {editing === 'new' && <Editor key="new" page={null} all={list.data ?? []} onDone={(p) => { toast(t('wiki.saved')); setEditing(null); if (p) open(p); }} onCancel={() => setEditing(null)} />}
          {editing === 'edit' && page.data && <Editor key={`edit-${page.data.version}`} page={page.data} all={list.data ?? []} onDone={() => { toast(t('wiki.saved')); setEditing(null); }} onCancel={() => setEditing(null)} />}
          {!editing && !id && <p className="text-sm text-mute" data-testid="wiki-pick">{t('wiki.pick')}</p>}
          {!editing && id && <QueryFallback queries={[page]} testid="wiki-page-loading" />}
          {!editing && page.data && id && (
            <article className="space-y-3" data-testid="wiki-page">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold" data-testid="wiki-page-title">{page.data.title}</h2>
                {canWrite && (
                  <span className="ms-auto flex items-center gap-1">
                    <Tip text={t('wiki.edit')}><button className="btn px-2" aria-label={t('wiki.edit')} data-testid="wiki-edit" onClick={() => setEditing('edit')}><Pencil size={14} aria-hidden /></button></Tip>
                    <Tip text={t('wiki.hide_tip')}><button className="btn px-2" aria-label={t('wiki.hide_tip')} data-testid="wiki-hide" disabled={hide.isPending}
                      onClick={() => { if (window.confirm(t('wiki.hide_confirm'))) hide.mutate(page.data!.id, { onSuccess: () => { toast(t('wiki.hidden')); open(null); } }); }}><EyeOff size={14} aria-hidden /></button></Tip>
                  </span>
                )}
              </div>
              {hide.isError && <p role="alert" className="text-sm text-lateInk" data-testid="wiki-error">{errText(hide.error, t)}</p>}
              {page.data.sites.length > 0 && (
                <p className="flex flex-wrap items-center gap-1 text-xs" data-testid="wiki-sites"><span className="text-mute">{t('wiki.sites')}</span>
                  {page.data.sites.map((s) => <Link key={s.id} className="chip mono" to={`/sites/${s.id}`} data-testid={`wiki-site-${s.site_code}`}>{s.site_code}</Link>)}</p>
              )}
              <PageBody text={page.data.body ?? ''} />
              <p className="text-xs text-mute" data-testid="wiki-meta">{t('wiki.meta', { name: page.data.updated_by?.display_name ?? '', when: fmtDateTime(page.data.updated_at, lang), n: page.data.version })}</p>
              {!!page.data.history?.length && (
                <details className="text-xs" data-testid="wiki-history"><summary className="flex cursor-pointer items-center gap-1"><History size={12} aria-hidden />{t('wiki.history')}</summary>
                  <ul className="mt-1 space-y-0.5">{page.data.history.map((h) => <li key={h.version}>{t('wiki.history_row', { n: h.version, name: h.changed_by?.display_name ?? '', when: fmtDateTime(h.changed_at, lang), title: h.title })}</li>)}</ul></details>
              )}
            </article>
          )}
        </main>
      </div>
    </div>
  );
}

function Editor({ page, all, onDone, onCancel }: { page: WikiPage | null; all: WikiPage[]; onDone: (id: string | null) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const cfg = useWikiSettings();
  const create = useCreateWikiPage(), update = useUpdateWikiPage();
  const [title, setTitle] = useState(page?.title ?? '');
  const [body, setBody] = useState(page?.body ?? '');
  const [parent, setParent] = useState(page?.parent_id ?? '');
  const [sites, setSites] = useState<SiteChip[]>((page?.sites ?? []).map((s) => ({ id: s.id, code: s.site_code })));
  const max = cfg.data?.max_body ?? 20000;
  const busy = create.isPending || update.isPending;
  const err = create.error ?? update.error;
  const ok = title.trim().length >= 1 && title.length <= 120 && body.length <= max;
  const input = { parent_id: parent || null, title: title.trim(), body, site_ids: sites.map((s) => s.id) };
  const dirty = title !== (page?.title ?? '') || body !== (page?.body ?? '') || parent !== (page?.parent_id ?? '') || sites.map((x) => x.id).join() !== (page?.sites ?? []).map((x) => x.id).join();
  const savedRef = useRef(false);
  const submit = () => {
    if (page) update.mutate({ ...input, id: page.id, version: page.version }, { onSuccess: () => { savedRef.current = true; onDone(page.id); } });
    else create.mutate(input, { onSuccess: (r) => { savedRef.current = true; onDone((r as WikiPage).id); } });
  };
  return (
    <form className="space-y-3" data-testid="wiki-editor" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) submit(); }}>
      <UnsavedGuard scope="inline" dirty={() => dirty && !busy && !savedRef.current} label={t('wiki.f_title')} />
      <label className="block text-sm"><span className="font-semibold">{t('wiki.f_title')}</span>
        <input className="input mt-1" data-testid="wiki-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} dir="auto" /></label>
      <label className="block text-sm"><span className="font-semibold">{t('wiki.f_parent')}</span>
        <select className="input mt-1" data-testid="wiki-parent" value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="">{t('wiki.no_parent')}</option>
          {all.filter((p) => p.id !== page?.id).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select></label>
      <label className="block text-sm"><span className="font-semibold">{t('wiki.f_body')}</span>
        <textarea className="input mt-1 min-h-48" data-testid="wiki-text" value={body} dir="auto" onChange={(e) => setBody(e.target.value)} />
        <span className={`text-xs ${body.length > max ? 'text-lateInk' : 'text-mute'}`} data-testid="wiki-count">{body.length} / {max}</span>
        <span className="block text-xs text-mute">{t('wiki.f_body_note')}</span></label>
      <div className="text-sm"><span className="font-semibold">{t('wiki.f_sites')}</span>
        <div className="mt-1 flex flex-wrap items-center gap-1" data-testid="wiki-edit-sites">
          {sites.map((s) => (
            <span key={s.id} className="chip mono" data-testid={`wiki-chip-${s.code}`}>{s.code}
              <Tip text={t('common.clear')}><button type="button" className="ms-1" aria-label={`${t('common.clear')} ${s.code}`} data-testid={`wiki-chip-x-${s.code}`} onClick={() => setSites(sites.filter((x) => x.id !== s.id))}><X size={10} aria-hidden /></button></Tip>
            </span>
          ))}
        </div>
        <div className="mt-1 max-w-xs"><SitePicker value={null} onChange={(s) => s && !sites.some((x) => x.id === s.id) && setSites([...sites, { id: s.id, code: s.code }])} /></div>
      </div>
      {err && <p role="alert" className="text-sm text-lateInk" data-testid="wiki-save-error">{errText(err, t)}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-accent" data-testid="wiki-submit" disabled={!ok || busy}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="wiki-cancel" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}
