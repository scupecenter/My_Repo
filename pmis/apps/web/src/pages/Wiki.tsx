import { BookOpen, CheckCircle2, Clock, EyeOff, History, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { cleanBlocks, DocBlocksView, RichDocEditor, type DocBlock } from '@/components/RichDocEditor';
import { SitePicker } from '@/components/RegisterFields';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { fmtDateTime } from '@/lib/time';
import { useHideWikiPage, useSaveWikiPage, useVerifyWikiPage, useWikiPage, useWikiPages, useWikiSettings, useWikiStale, type WikiPage } from '@/api/wiki';

/** The verification stamp as people read it: green while current, amber when the re-verification falls due, red when overdue. */
function StateChip({ p }: { p: WikiPage }) {
  const { t } = useTranslation();
  const cls = p.verification_state === 'verified' ? 'bg-doneBg text-doneInk' : p.verification_state === 'unverified' ? 'bg-card2 text-mute' : p.verification_state === 'due_soon' ? 'bg-warnBg text-warnInk' : 'bg-lateBg text-lateInk';
  return (
    <span className={`chip ${cls}`} data-testid="wiki-state" data-state={p.verification_state}>
      {p.verification_state === 'verified' ? <CheckCircle2 size={12} aria-hidden /> : <Clock size={12} aria-hidden />}
      {t(`wiki.state_${p.verification_state}`)} · {new Date(p.due_at).toLocaleDateString()}
    </span>
  );
}

type SiteChip = { id: string; code: string };

/**
 * Wiki / knowledge base (FT-08): nested pages by team, each with an owner and a verification stamp. A page whose
 * re-verification falls due is listed under "needs re-verification" and its owner is notified by the alert-rules engine
 * (kind wiki_verification_due). Pages are authored in the shared rich-doc editor, the same one the collaborative docs use.
 * 0.15.8066: search, links to the sites a page is about (only the ones the caller can see come back), the earlier texts
 * under History, a hide that never deletes, and the switch in Settings > Documents > Pages (off stops writing, reading stays).
 */
export function Wiki() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const { id } = useParams();
  const cfg = useWikiSettings();
  const [q, setQ] = useState('');
  const [siteFilter, setSiteFilter] = useState<SiteChip | null>(null);
  const pages = useWikiPages(q, siteFilter?.id ?? null);
  const stale = useWikiStale();
  const page = useWikiPage(id ?? null);
  const save = useSaveWikiPage();
  const hide = useHideWikiPage();
  const verify = useVerifyWikiPage();
  const [editing, setEditing] = useState(false);
  const [team, setTeam] = useState('');
  const [title, setTitle] = useState('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [sites, setSites] = useState<SiteChip[]>([]);
  const [blocks, setBlocks] = useState<DocBlock[]>([{ type: 'p', text: '' }]);
  useUnsavedGuard({ scope: 'pages', dirty: editing, label: t('wiki.title') });
  // after a first save the page opens only once the editor is closed and the guard has seen it clean, or it asks about unsaved changes that are saved
  const openId = useRef<string | null>(null);
  useEffect(() => { if (openId.current && !editing) { const target = openId.current; openId.current = null; nav(`/wiki/${target}`); } }, [editing, nav]);
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const canWrite = !!cfg.data?.can_write && cfg.data.enabled;
  const searching = q.trim().length > 0 || siteFilter !== null;

  const items = useMemo(() => pages.data?.items ?? [], [pages.data]);
  const teams = useMemo(() => [...new Set(items.map((p) => p.team))].sort(), [items]);
  const childrenOf = (pid: string | null) => items.filter((p) => p.parent_id === pid).sort((a, b) => a.title.localeCompare(b.title));
  const depthOf = (p: WikiPage): number => {
    let d = 0;
    let cur: WikiPage | undefined = p;
    while (cur?.parent_id) { d += 1; cur = items.find((x) => x.id === cur!.parent_id); }
    return d;
  };

  const startNew = () => {
    setEditing(true);
    setTeam(teams[0] ?? '');
    setTitle('');
    setParentId(null);
    setSites([]);
    setBlocks([{ type: 'p', text: '' }]);
    nav('/wiki');
  };
  const startEdit = (p: WikiPage) => {
    setEditing(true);
    setTeam(p.team);
    setTitle(p.title);
    setParentId(p.parent_id);
    setSites((p.sites ?? []).map((s) => ({ id: s.id, code: s.site_code })));
    setBlocks(p.body.length > 0 ? p.body : [{ type: 'p', text: '' }]);
  };
  const submit = () => {
    const body = cleanBlocks(blocks);
    const input = { parent_id: parentId, team: team.trim(), title: title.trim(), body, site_ids: sites.map((s) => s.id) };
    if (id && page.data) {
      save.mutate({ id, version: page.data.version, body: input },
        { onSuccess: () => setEditing(false) });
    } else {
      save.mutate({ body: input },
        { onSuccess: (r) => { openId.current = r.id; setEditing(false); } });
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]" data-testid="wiki-page">
      <section className="card space-y-2 p-3">
        <div className="flex items-center gap-2">
          <h1 className="flex flex-1 items-center gap-2 text-lg font-bold"><BookOpen size={18} aria-hidden /> {t('wiki.title')}</h1>
          {canWrite && <button type="button" className="btn px-2 py-1" data-testid="wiki-new" onClick={startNew}><Plus size={14} aria-hidden /> {t('wiki.new')}</button>}
        </div>
        {cfg.data && !cfg.data.enabled && <p className="rounded bg-card2 px-2 py-1 text-xs text-mute" data-testid="wiki-off">{t('wiki.off')}</p>}
        {stale.data && stale.data.items.length > 0 && (
          <p className="rounded bg-lateBg px-2 py-1 text-xs text-lateInk" data-testid="wiki-stale-count">
            {t('wiki.stale_n', { n: stale.data.items.length })}
          </p>
        )}
        <input className="input" data-testid="wiki-search" aria-label={t('wiki.search')} placeholder={t('wiki.search')} value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
        <div className="text-xs text-mute">{t('wiki.site_filter')}</div>
        {siteFilter
          ? <span className="flex items-center gap-2 text-sm" data-testid="wiki-filter-site"><b className="mono">{siteFilter.code}</b>
              <Tip text={t('common.clear')}><button type="button" className="btn px-1 py-0.5" aria-label={t('common.clear')} data-testid="wiki-filter-clear" onClick={() => setSiteFilter(null)}><X size={12} aria-hidden /></button></Tip></span>
          : !(editing || (!id && items.length === 0)) && <SitePicker value={null} onChange={(x) => x && setSiteFilter({ id: x.id, code: x.code })} />}
        {pages.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
        <ul className="space-y-0.5 text-sm" data-testid="wiki-list">
          {searching
            ? items.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => nav(`/wiki/${p.id}`)} data-testid={`wiki-row-${p.id}`} data-state={p.verification_state}
                    className={`flex w-full items-center gap-1 rounded px-2 py-1 text-start hover:bg-card2 ${p.id === (id ?? null) ? 'bg-accentSoft font-semibold' : ''}`}>
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                    {p.verification_state !== 'verified' && <span className={`h-2 w-2 shrink-0 rounded-full ${p.verification_state === 'overdue' ? 'bg-lateInk' : 'bg-warnInk'}`} aria-hidden />}
                  </button>
                </li>
              ))
            : childrenOf(null).map((p) => (
                <WikiRow key={p.id} p={p} depth={0} current={id ?? null} childrenOf={childrenOf} depthOf={depthOf} nav={nav} />
              ))}
          {items.length === 0 && !pages.isPending && <li className="text-mute">{t('wiki.empty')}</li>}
        </ul>
      </section>
      <section className="card space-y-3 p-4">
        {editing || (!id && items.length === 0) ? (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-sm">{t('wiki.team')}
                <input className="input mt-1 w-full" list="wiki-teams" value={team} onChange={(e) => setTeam(e.target.value)} data-testid="wiki-team" />
                <datalist id="wiki-teams">{teams.map((tm) => <option key={tm} value={tm} />)}</datalist>
              </label>
              <label className="text-sm">{t('wiki.f_parent')}
                <select className="input mt-1 w-full" value={parentId ?? ''} onChange={(e) => setParentId(e.target.value === '' ? null : e.target.value)} data-testid="wiki-parent">
                  <option value="">{t('wiki.no_parent')}</option>
                  {items.filter((p) => p.id !== id).map((p) => <option key={p.id} value={p.id}>{`${'— '.repeat(depthOf(p))}${p.title}`}</option>)}
                </select>
              </label>
            </div>
            <label className="block text-sm">{t('wiki.page_title')}
              <input className="input mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="wiki-title" />
            </label>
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
            <div className="text-sm"><span className="font-semibold">{t('wiki.f_body')}</span>
              <RichDocEditor value={blocks} onChange={setBlocks} testid="wiki-editor" />
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn" data-testid="wiki-save" disabled={!title.trim() || !team.trim() || save.isPending} onClick={submit}>{t('common.save')}</button>
              <button type="button" className="btn" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
            </div>
            {save.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
          </div>
        ) : id && page.data ? (
          <article>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 flex-1 text-xl font-bold">{page.data.title}</h2>
              <StateChip p={page.data} />
            </div>
            <p className="text-sm text-mute" data-testid="wiki-meta">
              {t('wiki.team_name', { team: page.data.team })}
              {page.data.owner ? ` · ${t('wiki.owner_name', { name: page.data.owner.display_name })}` : ''}
              {page.data.last_verified_at ? ` · ${t('wiki.verified_on', { date: new Date(page.data.last_verified_at).toLocaleDateString() })}` : ''}
            </p>
            {page.data.sites.length > 0 && (
              <p className="mt-1 flex flex-wrap items-center gap-1 text-xs" data-testid="wiki-sites"><span className="text-mute">{t('wiki.sites')}</span>
                {page.data.sites.map((s) => <Link key={s.id} className="chip mono" to={`/sites/${s.id}`} data-testid={`wiki-site-${s.site_code}`}>{s.site_code}</Link>)}</p>
            )}
            <div className="mt-3">
              <DocBlocksView blocks={page.data.body} />
            </div>
            {!!page.data.history?.length && (
              <details className="mt-3 text-xs" data-testid="wiki-history"><summary className="flex cursor-pointer items-center gap-1"><History size={12} aria-hidden />{t('wiki.history')}</summary>
                <ul className="mt-1 space-y-0.5">{page.data.history.map((h) => <li key={h.version} data-testid={`wiki-history-${h.version}`}>{t('wiki.history_row', { n: h.version, title: h.title, name: h.changed_by?.display_name ?? '', when: fmtDateTime(h.changed_at, lang) })}</li>)}</ul></details>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {canWrite && <button type="button" className="btn" data-testid="wiki-edit" onClick={() => startEdit(page.data!)}>{t('common.edit')}</button>}
              <button type="button" className="btn" data-testid="wiki-verify" disabled={verify.isPending} onClick={() => verify.mutate({ id: page.data!.id })}><CheckCircle2 size={14} aria-hidden /> {t('wiki.verify_now')}</button>
              {canWrite && (
                <Tip text={t('wiki.hide_tip')}><button type="button" className="btn" aria-label={t('wiki.hide_tip')} data-testid="wiki-hide" disabled={hide.isPending}
                  onClick={() => { if (window.confirm(t('wiki.hide_confirm'))) hide.mutate(page.data!.id, { onSuccess: () => { toast(t('wiki.hidden')); nav('/wiki'); } }); }}><EyeOff size={14} aria-hidden /></button></Tip>
              )}
            </div>
            {verify.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
            {hide.isError && <p role="alert" className="text-sm text-lateInk" data-testid="wiki-hide-error">{t('common.error')}</p>}
          </article>
        ) : (
          <p className="text-sm text-mute">{t('wiki.pick')}</p>
        )}
      </section>
    </div>
  );
}

function WikiRow({ p, depth, current, childrenOf, depthOf, nav }: { p: WikiPage; depth: number; current: string | null; childrenOf: (pid: string | null) => WikiPage[]; depthOf: (p: WikiPage) => number; nav: (to: string) => void }) {
  const kids = childrenOf(p.id);
  return (
    <li>
      <button type="button" onClick={() => nav(`/wiki/${p.id}`)} data-testid={`wiki-row-${p.id}`} data-state={p.verification_state}
        className={`flex w-full items-center gap-1 rounded px-2 py-1 text-start hover:bg-card2 ${current === p.id ? 'bg-accentSoft font-semibold' : ''}`}
        style={{ paddingInlineStart: `${8 + depth * 14}px` }}>
        <span className="min-w-0 flex-1 truncate">{p.title}</span>
        {p.verification_state !== 'verified' && <span className={`h-2 w-2 shrink-0 rounded-full ${p.verification_state === 'overdue' ? 'bg-lateInk' : 'bg-warnInk'}`} aria-hidden />}
      </button>
      {kids.map((k) => <ul key={k.id}><WikiRow p={k} depth={depth + 1} current={current} childrenOf={childrenOf} depthOf={depthOf} nav={nav} /></ul>)}
    </li>
  );
}
