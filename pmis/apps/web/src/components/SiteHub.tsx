import { ArrowLeft } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { useUiFeatures } from '@/api/uiFeatures';
import { useSiteMasterRowsPaged, useSiteMasterSections } from '@/api/siteMaster';
import { decodeFilter, encodeFilter } from '@/api/views';
import { fmtDate } from '@/lib/time';
import { isSiteHubBuiltin, resolveSiteHubLists, resolveSiteHubPersonalScope, siteHubName, siteHubSubmenus } from '@/lib/siteMasterMenus';
import { SavedViews } from './SavedViews';
import { StandardTable, type StdCol } from './StandardTable';
import { UnifiedFilter } from './UnifiedFilter';

type HubRow = { site_id: string; site_code: string; values: Record<string, string | null> };

/**
 * The Site Hub: ONE table of full site data. The scope filter (multi-select of the Site Master menus: Design & Acquisition, SOW, CW, TE, HOTO, O&M, Dismantle seventh and last, plus any admin-added custom row) decides
 * which columns show, in the order the scopes were chosen (an admin defines the lists, their order and the default scopes in Settings > Registers > Site Hub alone; the choice here is a personal preference and never edits that definition); with no
 * scope chosen every column of the Master shows. The old sub-menu routes (`/sites?section=cw`) keep working and `scope=cw` here is the same menu as a preset.
 * It is built on StandardTable (column menu, group by, summary, export, saved views) and the + Filter tree, over the same rows endpoint as the menus
 * (`GET /site-master/master/rows`), so the rows, the filters and what a person may see are the Site Master's own. Read only: no cell is edited here.
 */
export function SiteHub() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const hub = useUiFeatures().site_hub;
  const me = useMe(true).data;
  // No assignment = zero: a person with no active assignment (and no System Admin membership) sees a clear
  // zero state and no rows, counts or names at all; the server applies the same rule to the rows themselves.
  const noAssignment = !!me && !me.is_system_admin && !(me.assignments ?? []).some((a) => a.is_active_now);
  const sections = useSiteMasterSections(!noAssignment);
  const menus = sections.data?.items ?? [];
  const adv = sp.get('adv') ?? '';
  const tree = decodeFilter(adv);
  const q = sp.get('q') ?? '';
  const rowsQ = useSiteMasterRowsPaged(noAssignment ? undefined : 'master', { q: q.trim() || undefined, filter: adv || undefined });
  const rows: HubRow[] = useMemo(() => (rowsQ.data?.pages ?? []).flatMap((p) => p.rows), [rowsQ.data]);
  // A project copy pinned at approval reads its pinned lists; publishing a newer definition changes the
  // live lists only. No pin in the rows answer = the live definition.
  const lists = resolveSiteHubLists(rowsQ.data?.pages[0]?.site_hub_pin ?? null, hub?.names);
  const scopeKeys = siteHubSubmenus(lists).map((m) => m.key);
  // Settings order first, then any scope the setting does not name
  const ordered = useMemo(() => {
    const first = (hub?.scopes ?? []).filter((k) => scopeKeys.includes(k));
    return [...first, ...scopeKeys.filter((k) => !first.includes(k))];
  }, [hub?.scopes]); // eslint-disable-line react-hooks/exhaustive-deps
  // Personal preference (URL/saved view) is separate from the definition: it only picks defined lists.
  const fromUrl = resolveSiteHubPersonalScope((sp.get('scope') ?? '').split(','), siteHubSubmenus(lists));
  const chosen = sp.has('scope') ? fromUrl : (hub?.default_scopes ?? []).filter((k) => scopeKeys.includes(k));
  const setScope = (next: string[]) => setSp((p) => { const n = new URLSearchParams(p); n.set('layout', 'hub'); n.set('scope', next.join(',')); return n; }, { replace: true });
  const toggle = (k: string) => setScope(chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k]);
  const master = menus.find((m) => m.key === 'master');
  const hidden = new Set(hub?.hidden_cols ?? []);
  const pinned = Math.max(0, Math.min(6, hub?.pinned ?? 2));
  const chosenKey = chosen.join(',');
  const hiddenKey = (hub?.hidden_cols ?? []).join(',');
  const columns = useMemo(() => {
    const seen = new Set<number>();
    const out: NonNullable<typeof master>['columns'] = [];
    const add = (cs: NonNullable<typeof master>['columns']) => { for (const c of cs) if (!seen.has(c.ord) && !hidden.has(c.ord)) { seen.add(c.ord); out.push(c); } };
    if (!chosen.length) add(master?.columns ?? []);
    else for (const k of chosen) add(isSiteHubBuiltin(k) ? (menus.find((m) => m.key === k)?.columns ?? []) : (master?.columns ?? [])); // a custom row has no section: it shows every Master column
    return out;
  }, [menus, master, chosenKey, hiddenKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const cols: StdCol<HubRow>[] = columns.map((c, i) => {
    const text = (r: HubRow) => { const v = r.values[String(c.ord)] ?? ''; return c.value_type === 'date' && v ? fmtDate(v.slice(0, 10), i18n.language) : v; };
    return {
      id: `c${c.ord}`, label: (ar && c.name_ar) || c.header, w: c.ord <= 4 ? 140 : 150, pinned: i < pinned,
      text, cell: (r) => (c.ord === 2 ? <Link className="mono font-semibold text-accentText hover:underline" to={`/sites/${r.site_id}`}>{text(r) || r.site_code}</Link> : <>{text(r)}</>),
    };
  });
  const name = (k: string) => siteHubName(lists, k, ar);
  if (noAssignment) {
    return (
      <div className="space-y-2" data-testid="site-hub">
        <h1 className="text-2xl font-bold">{siteHubName(lists, 'hub', ar)}</h1>
        <p className="card p-4 text-sm text-mute" role="status" data-testid="site-hub-no-assignment">{t('siteHub.no_assignment', { count: 0 })}</p>
      </div>
    );
  }
  const bound = siteHubSubmenus(lists).filter((n) => chosen.includes(n.key) && n.register_key);
  return (
    <div className="space-y-2" data-testid="site-hub">
      <div className="flex flex-wrap items-center gap-2">
        <Link className="btn px-2 py-1 text-xs" to="/sites" data-testid="site-hub-back"><ArrowLeft size={14} className="rtl:rotate-180" aria-hidden />{t('siteHub.back')}</Link>
        <h1 className="text-2xl font-bold">{siteHubName(hub?.names, 'hub', ar)}</h1>
      </div>
      <p className="text-sm text-mute">{t('siteHub.subtitle')}</p>
      <div role="group" aria-label={t('siteHub.scope')} className="flex flex-wrap items-center gap-1" data-testid="site-hub-scope">
        <span className="text-xs font-semibold text-mute">{t('siteHub.scope')}</span>
        {ordered.map((k) => {
          const on = chosen.includes(k);
          const pos = chosen.indexOf(k);
          return <button key={k} type="button" aria-pressed={on} data-testid={`site-hub-scope-${k}`} onClick={() => toggle(k)} className={`btn px-2 py-1 text-xs ${on ? 'bg-accentSoft text-accentText' : ''}`}>{on && chosen.length > 1 ? `${pos + 1}. ` : ''}{name(k)}</button>;
        })}
        {chosen.length > 0 && <button type="button" className="btn px-2 py-1 text-xs" data-testid="site-hub-scope-all" onClick={() => setScope([])}>{t('siteHub.all')}</button>}
        {bound.map((n) => (
          <Link key={n.key} className="btn px-2 py-1 text-xs" data-testid={`site-hub-register-${n.key}`} to={`/registers/${n.register_key}`}>{name(n.key)}: {n.register_key}</Link>
        ))}
      </div>
      <StandardTable<HubRow> screen="site-hub" testid="site-hub-table" cols={cols} rows={rows} rowId={(r) => r.site_id} rowTestId={(r) => `site-hub-row-${r.site_code}`}
        loading={sections.isLoading || rowsQ.isLoading} error={sections.isError || rowsQ.isError} onRetry={() => { void sections.refetch(); void rowsQ.refetch(); }}
        empty={t('siteHub.empty')} exportName="site-hub" noun="sites" total={rowsQ.data?.pages[0]?.filtered} query={q} onQuery={(v) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set('q', v); else n.delete('q'); return n; }, { replace: true })}
        hasMore={!!rowsQ.hasNextPage} onMore={() => void rowsQ.fetchNextPage()} loadingMore={rowsQ.isFetchingNextPage} onOpen={(r) => nav(`/sites/${r.site_id}`)}
        views={<SavedViews<Record<string, unknown>> screen="site-hub" value={{ scope: chosen.join(','), q, ...(tree ? { advanced: tree } : {}) }} empty={{ scope: '', q: '' }}
          onApply={(v) => setSp((p) => { const n = new URLSearchParams(p); n.set('layout', 'hub'); n.set('scope', resolveSiteHubPersonalScope(String(v.scope ?? '').split(','), siteHubSubmenus(lists)).join(',')); n.set('q', String(v.q ?? '')); const a = encodeFilter(v.advanced as never); if (a) n.set('adv', a); else n.delete('adv'); return n; }, { replace: true })} />}
        filter={<UnifiedFilter screen="site360-master" value={tree} onChange={(tr) => setSp((p) => { const n = new URLSearchParams(p); const a = encodeFilter(tr); if (a) n.set('adv', a); else n.delete('adv'); return n; }, { replace: true })} onClearAll={() => setSp((p) => { const n = new URLSearchParams(p); n.delete('adv'); n.delete('q'); return n; }, { replace: true })} />} />
    </div>
  );
}
