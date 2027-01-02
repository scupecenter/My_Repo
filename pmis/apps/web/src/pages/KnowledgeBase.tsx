import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, Download, ExternalLink, Paperclip, Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '@/api/client';
import { downloadDocument } from '@/api/documents';
import type { DocumentListItem } from '@/api/documents';
import { useKbArticle, useKbList, useKbOps, useKbRevisions, useKbSettings, type KbArticle, type KbArticleSummary, type KbStatus } from '@/api/knowledgeBase';
import { useRoles } from '@/api/sites';
import type { Page } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { SearchBox } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { Markdown } from '@/lib/markdown';
import { fmtDate } from '@/lib/time';
import { Select } from '@/components/ui/Select';

const STATUSES: KbStatus[] = ['draft', 'published', 'archived'];
const pick = (lang: string, en: string, ar?: string | null) => (lang.startsWith('ar') && ar ? ar : en);
const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

interface Form { slug: string; category: string; route: string; sort: string; roles: string[]; title_en: string; title_ar: string; summary_en: string; summary_ar: string; body_en: string; body_ar: string }
const emptyForm: Form = { slug: '', category: 'general', route: '', sort: '0', roles: [], title_en: '', title_ar: '', summary_en: '', summary_ar: '', body_en: '', body_ar: '' };
const formOf = (a: KbArticle): Form => ({ slug: a.slug, category: a.category, route: a.route ?? '', sort: String(a.sort), roles: [...a.roles], title_en: a.title_en, title_ar: a.title_ar ?? '', summary_en: a.summary_en ?? '', summary_ar: a.summary_ar ?? '', body_en: a.body_en, body_ar: a.body_ar ?? '' });
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').split('-').filter(Boolean).join('-').slice(0, 80);

/** The editor of one page: titles, summary and body in English and Arabic (with a preview), the screen it explains, the audience roles. */
function Editor({ article, onClose, onSaved }: { article: KbArticle | null; onClose: () => void; onSaved: (a: KbArticle) => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ops = useKbOps();
  const roles = useRoles();
  const [f, setF] = useState<Form>(article ? formOf(article) : emptyForm);
  const [preview, setPreview] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const busy = ops.create.isPending || ops.update.isPending;
  const err = ops.create.error ?? ops.update.error;
  const body = () => ({
    slug: f.slug || slugOf(f.title_en), category: f.category.trim() || 'general', route: f.route.trim() || null, sort: Number(f.sort) || 0, roles: f.roles,
    title_en: f.title_en.trim(), title_ar: f.title_ar.trim() || null, summary_en: f.summary_en.trim() || null, summary_ar: f.summary_ar.trim() || null,
    body_en: f.body_en, body_ar: f.body_ar.trim() ? f.body_ar : null,
  });
  const submit = (reason: string) => {
    const done = (a: KbArticle) => { toast(t('kb.saved')); onSaved(a); };
    if (article) ops.update.mutate({ id: article.id, version: article.version, body: { ...body(), reason } as never }, { onSuccess: done });
    else ops.create.mutate({ ...body(), reason } as never, { onSuccess: done });
  };
  return (
    <FormDialog open onClose={onClose} testid="kb-editor" wide title={t(article ? 'kb.edit_page' : 'kb.new_page')} busy={busy} disabled={!f.title_en.trim() || !f.body_en.trim()} error={err ? errText(err, t) : null} onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">{t('kb.title_en')}<input className="input mt-1 font-normal" data-testid="kb-f-title-en" value={f.title_en} onChange={(e) => set('title_en', e.target.value)} maxLength={200} /></label>
        <label className="text-sm font-semibold">{t('kb.title_ar')}<input dir="rtl" className="input mt-1 font-normal" data-testid="kb-f-title-ar" value={f.title_ar} onChange={(e) => set('title_ar', e.target.value)} maxLength={200} /></label>
        <label className="text-sm font-semibold">{t('kb.slug')}<input dir="ltr" className="input mt-1 font-normal" data-testid="kb-f-slug" value={f.slug} placeholder={slugOf(f.title_en)} onChange={(e) => set('slug', e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('kb.category')}<input dir="ltr" className="input mt-1 font-normal" data-testid="kb-f-category" value={f.category} onChange={(e) => set('category', e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('kb.route')}<input dir="ltr" className="input mt-1 font-normal" data-testid="kb-f-route" value={f.route} placeholder="/sites" onChange={(e) => set('route', e.target.value)} /><span className="text-xs font-normal text-mute">{t('kb.route_hint')}</span></label>
        <label className="text-sm font-semibold">{t('kb.sort')}<input type="number" min={0} className="input mt-1 font-normal" data-testid="kb-f-sort" value={f.sort} onChange={(e) => set('sort', e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('kb.summary_en')}<input className="input mt-1 font-normal" data-testid="kb-f-summary-en" value={f.summary_en} onChange={(e) => set('summary_en', e.target.value)} maxLength={500} /></label>
        <label className="text-sm font-semibold">{t('kb.summary_ar')}<input dir="rtl" className="input mt-1 font-normal" data-testid="kb-f-summary-ar" value={f.summary_ar} onChange={(e) => set('summary_ar', e.target.value)} maxLength={500} /></label>
      </div>
      <fieldset className="space-y-1" data-testid="kb-f-roles">
        <legend className="text-sm font-semibold">{t('kb.audience')}</legend>
        <p className="text-xs text-mute">{t('kb.audience_hint')}</p>
        <div className="flex flex-wrap gap-2">
          {(roles.data ?? []).map((r) => (
            <label key={r.code} className="chip inline-flex items-center gap-1 text-sm">
              <input type="checkbox" checked={f.roles.includes(r.code)} onChange={(e) => set('roles', e.target.checked ? [...f.roles, r.code] : f.roles.filter((x) => x !== r.code))} />{pick(i18n.language, r.name_en, r.name_ar)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center justify-between"><span className="text-sm font-semibold">{t('kb.body')}</span><button type="button" className="btn text-sm" data-testid="kb-f-preview" aria-pressed={preview} onClick={() => setPreview(!preview)}>{t(preview ? 'kb.edit' : 'kb.preview')}</button></div>
      {preview ? (
        <div className="card grid gap-3 p-3 sm:grid-cols-2"><Markdown source={f.body_en} testid="kb-f-preview-en" /><div dir="rtl"><Markdown source={f.body_ar} testid="kb-f-preview-ar" /></div></div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <textarea className="input min-h-48 font-mono text-sm" data-testid="kb-f-body-en" aria-label={t('kb.body_en')} placeholder={t('kb.body_en')} value={f.body_en} onChange={(e) => set('body_en', e.target.value)} />
          <textarea dir="rtl" className="input min-h-48 font-mono text-sm" data-testid="kb-f-body-ar" aria-label={t('kb.body_ar')} placeholder={t('kb.body_ar')} value={f.body_ar} onChange={(e) => set('body_ar', e.target.value)} />
        </div>
      )}
      <p className="text-xs text-mute">{t('kb.markdown_hint')}</p>
    </FormDialog>
  );
}

/** Attach a file of the Document Library: a search over the library, then one click. The file stays where it is; the page links to it. */
function Attach({ article, onClose }: { article: KbArticle; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const ops = useKbOps();
  const [q, setQ] = useState('');
  const [file, setFile] = useState<string | null>(null);
  const hits = useQuery({ queryKey: ['kb-file-pick', q], enabled: q.trim().length >= 2, queryFn: () => api.get<Page<DocumentListItem>>('/documents', { query: { q: q.trim(), limit: 20 } }).then((r) => r.items) });
  const taken = new Set(article.files.map((x) => x.file_id));
  return (
    <FormDialog open onClose={onClose} testid="kb-attach" title={t('kb.attach_title')} busy={ops.attach.isPending} disabled={!file} error={ops.attach.error ? errText(ops.attach.error, t) : null}
      onSubmit={(reason) => ops.attach.mutate({ id: article.id, file_id: file!, reason }, { onSuccess: () => { toast(t('kb.saved')); onClose(); } })}>
      <p className="text-sm text-mute">{t('kb.attach_hint')}</p>
      <SearchBox value={q} onChange={setQ} testid="kb-attach-search" placeholder={t('kb.attach_search')} label={t('kb.attach_search')} />
      <ul className="max-h-56 space-y-1 overflow-auto" data-testid="kb-attach-hits">
        {(hits.data ?? []).filter((h) => !taken.has(h.file.id)).map((h) => (
          <li key={h.file.id}>
            <label className="flex items-center gap-2 rounded-md p-1 text-sm hover:bg-hover"><input type="radio" name="kb-file" checked={file === h.file.id} onChange={() => setFile(h.file.id)} data-testid={`kb-attach-pick-${h.file.id}`} />
              <span className="flex-1 break-all">{h.file.original_name}</span><span className="text-xs text-mute">{h.site_code}</span></label>
          </li>
        ))}
      </ul>
    </FormDialog>
  );
}

function Reader({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useKbArticle(id);
  const ops = useKbOps();
  const [edit, setEdit] = useState(false);
  const [attach, setAttach] = useState(false);
  const [hist, setHist] = useState(false);
  const [status, setStatus] = useState<KbStatus | null>(null);
  const [drop, setDrop] = useState<string | null>(null);
  const revs = useKbRevisions(id, hist);
  if (!q.data) return <QueryFallback queries={[q]} testid="kb-article-state" />;
  const a = q.data;
  const lang = i18n.language;
  return (
    <article className="space-y-4" data-testid="kb-reader">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" data-testid="kb-back" onClick={onBack}><ArrowLeft size={14} aria-hidden className="rtl:rotate-180" />{t('kb.back')}</button>
        <span className={`chip ${a.status === 'published' ? 'bg-accentSoft text-accentText' : ''}`} data-testid="kb-status">{t(`kb.status_${a.status}`)}</span>
        {a.route && <Link className="btn" to={a.route} data-testid="kb-open-screen"><ExternalLink size={14} aria-hidden />{t('kb.open_screen')}</Link>}
        {a.can_edit && (
          <span className="ms-auto flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="kb-edit" onClick={() => setEdit(true)}><Pencil size={14} aria-hidden />{t('kb.edit')}</button>
            <button type="button" className="btn" data-testid="kb-attach-open" onClick={() => setAttach(true)}><Paperclip size={14} aria-hidden />{t('kb.attach')}</button>
            {STATUSES.filter((s) => s !== a.status).map((s) => <button key={s} type="button" className="btn" data-testid={`kb-set-${s}`} onClick={() => setStatus(s)}>{t(`kb.to_${s}`)}</button>)}
            <button type="button" className="btn" data-testid="kb-history" aria-pressed={hist} onClick={() => setHist(!hist)}>{t('kb.history')}</button>
          </span>
        )}
      </div>
      <header className="space-y-1">
        <h2 className="text-2xl font-bold" data-testid="kb-title">{pick(lang, a.title_en, a.title_ar)}</h2>
        {(a.summary_en || a.summary_ar) && <p className="text-mute">{pick(lang, a.summary_en ?? '', a.summary_ar)}</p>}
        <p className="text-xs text-mute">{t('kb.updated', { date: fmtDate(a.updated_at, lang) })}</p>
      </header>
      <div className="card p-4"><Markdown source={pick(lang, a.body_en, a.body_ar)} testid="kb-body" /></div>
      {a.files.length > 0 && (
        <section className="card space-y-2 p-4" data-testid="kb-files">
          <h3 className="font-bold">{t('kb.files')}</h3>
          <ul className="space-y-1">
            {a.files.map((x) => (
              <li key={x.file_id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`kb-file-${x.file_id}`}>
                <Paperclip size={14} aria-hidden /><span className="flex-1 break-all">{x.name}</span><span className="text-xs text-mute">{fmtSize(x.size_bytes)}</span>
                <button type="button" className="btn px-2 py-1" data-testid={`kb-download-${x.file_id}`} aria-label={t('kb.download', { name: x.name })} onClick={() => void downloadDocument(x.file_id)}><Download size={14} aria-hidden /></button>
                {a.can_edit && <button type="button" className="btn px-2 py-1" data-testid={`kb-detach-${x.file_id}`} aria-label={t('kb.detach', { name: x.name })} onClick={() => setDrop(x.file_id)}><X size={14} aria-hidden /></button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {hist && (
        <section className="card space-y-1 p-4" data-testid="kb-revisions">
          <h3 className="font-bold">{t('kb.history')}</h3>
          {revs.data?.map((r) => <p key={r.id} className="text-sm"><b>v{r.version}</b> · {t(`kb.action_${r.action}`)} · {fmtDate(r.at, lang)} · <span className="text-mute">{r.reason}</span></p>)}
        </section>
      )}
      {edit && <Editor article={a} onClose={() => setEdit(false)} onSaved={() => setEdit(false)} />}
      {attach && <Attach article={a} onClose={() => setAttach(false)} />}
      {status && (
        <FormDialog open onClose={() => setStatus(null)} testid="kb-status-dialog" title={t(`kb.to_${status}`)} busy={ops.setStatus.isPending} error={ops.setStatus.error ? errText(ops.setStatus.error, t) : null}
          onSubmit={(reason) => ops.setStatus.mutate({ id: a.id, version: a.version, status, reason }, { onSuccess: () => { toast(t('kb.saved')); setStatus(null); } })} />
      )}
      {drop && (
        <FormDialog open danger onClose={() => setDrop(null)} testid="kb-detach-dialog" title={t('kb.detach_title')} busy={ops.detach.isPending} error={ops.detach.error ? errText(ops.detach.error, t) : null}
          onSubmit={(reason) => ops.detach.mutate({ id: a.id, file_id: drop, reason }, { onSuccess: () => { toast(t('kb.saved')); setDrop(null); } })} />
      )}
    </article>
  );
}

function Card({ a, onOpen }: { a: KbArticleSummary; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <li>
      <button type="button" className="card block w-full space-y-1 p-3 text-start hover:bg-hover" data-testid={`kb-card-${a.slug}`} onClick={onOpen}>
        <span className="flex flex-wrap items-center gap-2"><b>{pick(i18n.language, a.title_en, a.title_ar)}</b>
          {a.status !== 'published' && <span className="chip text-xs">{t(`kb.status_${a.status}`)}</span>}
          {a.file_count > 0 && <span className="chip inline-flex items-center gap-1 text-xs"><Paperclip size={12} aria-hidden />{a.file_count}</span>}
        </span>
        {(a.summary_en || a.summary_ar) && <span className="block text-sm text-mute">{pick(i18n.language, a.summary_en ?? '', a.summary_ar)}</span>}
        <span className="block text-xs text-faint">{a.category}{a.route ? ` · ${a.route}` : ''}</span>
      </button>
    </li>
  );
}

/** Library > Knowledge Base (N-135): the in-system SOP pages. A page may be tied to a screen (its route) and to roles; the module is off until Settings turns it on. */
export function KnowledgeBase() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const settings = useKbSettings();
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState<KbStatus | ''>('');
  const [creating, setCreating] = useState(false);
  const open = sp.get('article');
  const list = useKbList({ q: q.trim() || undefined, category: category || undefined, status: status || undefined }, !!settings.data);
  const go = (id: string | null) => setSp(id ? { article: id } : {}, { replace: false });
  if (!settings.data) return <QueryFallback queries={[settings]} testid="kb-state" />;
  const on = settings.data.enabled;
  if (!on && !settings.data.can_edit) return <section data-testid="page-knowledge-base"><PageHeader title={t('kb.title')} /><EmptyState testid="kb-off" title={t('kb.off_title')} hint={t('kb.off_hint')} /></section>;
  return (
    <section data-testid="page-knowledge-base">
      <PageHeader title={t('kb.title')} subtitle={t('kb.subtitle')} testid="kb-header" context={<BookOpen size={18} aria-hidden className="text-faint" />} />
      {!on && <p role="status" className="card mb-3 p-3 text-sm text-mute" data-testid="kb-off-banner">{t('kb.off_banner')} <Link className="underline" to="/admin/settings/screens/knowledge-base">{t('kb.open_settings')}</Link></p>}
      {open ? <Reader id={open} onBack={() => go(null)} /> : (
        <>
          <div role="toolbar" className="mb-3 flex flex-wrap items-center gap-2">
            <SearchBox value={q} onChange={setQ} testid="kb-search" placeholder={t('kb.search')} label={t('kb.search')} />
            <Select className="input w-auto" data-testid="kb-category" aria-label={t('kb.category')} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{t('kb.all_categories')}</option>
              {(list.data?.categories ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            {list.data?.can_edit && (
              <Select className="input w-auto" data-testid="kb-status-filter" aria-label={t('kb.status')} value={status} onChange={(e) => setStatus(e.target.value as KbStatus | '')}>
                <option value="">{t('kb.all_statuses')}</option>
                {STATUSES.map((s) => <option key={s} value={s}>{t(`kb.status_${s}`)}</option>)}
              </Select>
            )}
            {list.data?.can_edit && <button type="button" className="btn btn-accent ms-auto" data-testid="kb-new" onClick={() => setCreating(true)}><Plus size={14} aria-hidden />{t('kb.new_page')}</button>}
          </div>
          {!list.data ? <QueryFallback queries={[list]} testid="kb-list-state" /> : list.data.items.length === 0 ? <EmptyState testid="kb-empty" title={t('kb.empty')} hint={t('kb.empty_hint')} /> : (
            <ul className="grid gap-2 md:grid-cols-2" data-testid="kb-list">{list.data.items.map((a) => <Card key={a.id} a={a} onOpen={() => go(a.id)} />)}</ul>
          )}
        </>
      )}
      {creating && <Editor article={null} onClose={() => setCreating(false)} onSaved={(a) => { setCreating(false); go(a.id); }} />}
    </section>
  );
}
