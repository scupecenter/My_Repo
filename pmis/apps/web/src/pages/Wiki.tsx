import { BookOpen, CheckCircle2, Clock, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { cleanBlocks, DocBlocksView, RichDocEditor, type DocBlock } from '@/components/RichDocEditor';
import { useSaveWikiPage, useVerifyWikiPage, useWikiPage, useWikiPages, useWikiStale, type WikiPage } from '@/api/wiki';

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

/**
 * Wiki / knowledge base (FT-08): nested pages by team, each with an owner and a verification stamp. A page whose
 * re-verification falls due is listed under "needs re-verification" and its owner is notified by the alert-rules engine
 * (kind wiki_verification_due). Pages are authored in the shared rich-doc editor, the same one the collaborative docs use.
 */
export function Wiki() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { id } = useParams();
  const pages = useWikiPages();
  const stale = useWikiStale();
  const page = useWikiPage(id ?? null);
  const save = useSaveWikiPage();
  const verify = useVerifyWikiPage();
  const [editing, setEditing] = useState(false);
  const [team, setTeam] = useState('');
  const [title, setTitle] = useState('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<DocBlock[]>([{ type: 'p', text: '' }]);

  const items = pages.data?.items ?? [];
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
    setBlocks([{ type: 'p', text: '' }]);
    nav('/wiki');
  };
  const startEdit = (p: WikiPage) => {
    setEditing(true);
    setTeam(p.team);
    setTitle(p.title);
    setParentId(p.parent_id);
    setBlocks(p.body.length > 0 ? p.body : [{ type: 'p', text: '' }]);
  };
  const submit = () => {
    const body = cleanBlocks(blocks);
    if (id && page.data) {
      save.mutate({ id, version: page.data.version, body: { parent_id: parentId, team: team.trim(), title: title.trim(), body } },
        { onSuccess: () => setEditing(false) });
    } else {
      save.mutate({ body: { parent_id: parentId, team: team.trim(), title: title.trim(), body } },
        { onSuccess: (r) => { setEditing(false); nav(`/wiki/${r.id}`); } });
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]" data-testid="wiki-page">
      <section className="card space-y-2 p-3">
        <div className="flex items-center gap-2">
          <h1 className="flex flex-1 items-center gap-2 text-lg font-bold"><BookOpen size={18} aria-hidden /> {t('wiki.title')}</h1>
          <button type="button" className="btn px-2 py-1" data-testid="wiki-new" onClick={startNew}><Plus size={14} aria-hidden /> {t('wiki.new')}</button>
        </div>
        {stale.data && stale.data.items.length > 0 && (
          <p className="rounded bg-lateBg px-2 py-1 text-xs text-lateInk" data-testid="wiki-stale-count">
            {t('wiki.stale_n', { n: stale.data.items.length })}
          </p>
        )}
        {pages.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
        <ul className="space-y-0.5 text-sm">
          {childrenOf(null).map((p) => (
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
              <label className="text-sm">{t('wiki.parent')}
                <select className="input mt-1 w-full" value={parentId ?? ''} onChange={(e) => setParentId(e.target.value === '' ? null : e.target.value)} data-testid="wiki-parent">
                  <option value="">{t('wiki.no_parent')}</option>
                  {items.filter((p) => p.id !== id).map((p) => <option key={p.id} value={p.id}>{`${'— '.repeat(depthOf(p))}${p.title}`}</option>)}
                </select>
              </label>
            </div>
            <label className="block text-sm">{t('wiki.page_title')}
              <input className="input mt-1 w-full" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="wiki-title" />
            </label>
            <RichDocEditor value={blocks} onChange={setBlocks} testid="wiki-editor" />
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
            <div className="mt-3">
              <DocBlocksView blocks={page.data.body} />
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="btn" data-testid="wiki-edit" onClick={() => startEdit(page.data!)}>{t('common.edit')}</button>
              <button type="button" className="btn" data-testid="wiki-verify" disabled={verify.isPending} onClick={() => verify.mutate({ id: page.data!.id })}><CheckCircle2 size={14} aria-hidden /> {t('wiki.verify_now')}</button>
            </div>
            {verify.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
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
