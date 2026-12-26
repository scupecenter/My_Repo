import { ArrowLeft } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { useUiFeatures } from '@/api/uiFeatures';
import { siteMasterSourceHref, useSaveSiteMasterCell, useSiteMasterRowsPaged, useSiteMasterSections, type SiteMasterRows } from '@/api/siteMaster';
import { decodeFilter, encodeFilter } from '@/api/views';
import { fmtDate } from '@/lib/time';
import { resolveSiteHubLists, resolveSiteHubPersonalScope, siteHubName, siteHubScopeColumns, siteHubSubmenus } from '@/lib/siteMasterMenus';
import { SavedViews } from './SavedViews';
import { StandardTable, type StdCol } from './StandardTable';
import { UnifiedFilter } from './UnifiedFilter';
import { Select } from '@/components/ui/Select';
import { SiteQrButton } from './SiteQr';

type HubRow = SiteMasterRows['rows'][number];
type HubCell = HubRow['cells'][string];

/**
 * The Site Hub: ONE table of full site data. The scope filter (multi-select of the Site Master menus: Design & Acquisition, SOW, CW, TE, HOTO, O&M, Dismantle seventh and last, plus any admin-added custom row) decides
 * which columns show, in the order the scopes were chosen (an admin defines the lists, their order and the default scopes in Settings > Registers > Site Hub alone; the choice here is a personal preference and never edits that definition); with no
 * scope chosen the full authorized view shows every Master column, each built-in menu is a partial perspective of the same records/tasks, and a custom
 * row with no section shows no column (fail closed, never all). The old sub-menu routes (`/sites?section=cw`) keep working and `scope=cw` here is the
 * same menu as a preset. It is built on StandardTable (column menu, group by, summary, export, saved views) and the + Filter tree, over the same rows
 * endpoint as the menus (`GET /site-master/master/rows`): the current source permissions decide, inside the site's region only - the Hub and its menus
 * grant nothing of their own, so count, search, filter and export carry no hidden value. Read by default: every linked value links to its ORIGINAL
 * source (register record, task, site), where editing follows that source's permission or its approved-request flow; a task-backed cell the caller
 * may edit (server-computed `editable`, re-checked by PATCH /tasks) edits inline and writes into the original task. A broken relation has no link.
 */
export function SiteHub({ projectId: projectProp }: { projectId?: string } = {}) {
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
  const menus = useMemo(() => sections.data?.items ?? [], [sections.data]);
  const adv = sp.get('adv') ?? '';
  const tree = decodeFilter(adv);
  const q = sp.get('q') ?? '';
  // Project perspective (slice 2b): the mounting project, or ?project_id= on the Hub route; absent is the
  // authorized general (PMO) perspective. The server is the fence; this only carries the context (rows query
  // and its cache key, site links, saved views) so one project's view never bleeds into another.
  const projectId = projectProp ?? sp.get('project_id') ?? undefined;
  const siteHref = (siteId: string) => (projectId ? `/sites/${siteId}?project_id=${projectId}` : `/sites/${siteId}`);
  const rowsQuery = { q: q.trim() || undefined, filter: adv || undefined, ...(projectId ? { project_id: projectId } : {}) };
  const rowsQ = useSiteMasterRowsPaged(noAssignment ? undefined : 'master', rowsQuery);
  const saveCell = useSaveSiteMasterCell('master', rowsQuery);
  const rows: HubRow[] = useMemo(() => (rowsQ.data?.pages ?? []).flatMap((p) => p.rows), [rowsQ.data]);
  // A project copy pinned at approval reads its pinned lists; publishing a newer definition changes the
  // live lists only. No pin in the rows answer = the live definition.
  const lists = resolveSiteHubLists(rowsQ.data?.pages[0]?.site_hub_pin ?? null, hub?.names);
  const scopeKeys = siteHubSubmenus(lists).map((m) => m.key);
  // Settings order first, then any scope the setting does not name
  const ordered = (() => {
    const first = (hub?.scopes ?? []).filter((k) => scopeKeys.includes(k));
    return [...first, ...scopeKeys.filter((k) => !first.includes(k))];
  })();
  // Personal preference (URL/saved view) is separate from the definition: it only picks defined lists.
  const fromUrl = resolveSiteHubPersonalScope((sp.get('scope') ?? '').split(','), siteHubSubmenus(lists));
  const chosen = sp.has('scope') ? fromUrl : (hub?.default_scopes ?? []).filter((k) => scopeKeys.includes(k));
  const setScope = (next: string[]) => setSp((p) => { const n = new URLSearchParams(p); n.set('layout', 'hub'); n.set('scope', next.join(',')); return n; }, { replace: true });
  const toggle = (k: string) => setScope(chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k]);
  const pinned = Math.max(0, Math.min(6, hub?.pinned ?? 2));
  const columns = siteHubScopeColumns(menus, chosen, new Set(hub?.hidden_cols ?? []));
  const qrCol: StdCol<HubRow> = {
    id: 'om_qr', label: t('workspace.om_qr'), w: 64, pinned: true,
    text: (r: HubRow) => r.site_code,
    cell: (r: HubRow) => (
      <span onClick={(e) => e.stopPropagation()}>
        <SiteQrButton
          site={{ id: r.site_id, site_code: r.site_code, name: r.values['3'] ?? r.site_code, name_ar: r.values['4'] ?? null }}
          testIdSuffix={r.site_code}
          query="workspace=om&view=OM"
        />
      </span>
    ),
  };
  const cols: StdCol<HubRow>[] = [qrCol, ...columns.map((c, i) => {
    const text = (r: HubRow) => { const v = r.values[String(c.ord)] ?? ''; return c.value_type === 'date' && v ? fmtDate(v.slice(0, 10), i18n.language) : v; };
    return {
      id: `c${c.ord}`, label: (ar && c.name_ar) || c.header, w: c.ord <= 4 ? 140 : 150, pinned: i < pinned,
      text,
      cell: (r: HubRow) => {
        if (c.ord === 2) return <Link className="mono font-semibold text-accentText hover:underline" to={siteHref(r.site_id)}>{text(r) || r.site_code}</Link>;
        const target = r.cells?.[String(c.ord)];
        if (target?.editable) {
          return <HubCellEdit row={r} ord={c.ord} target={target} value={r.values[String(c.ord)] ?? ''} ar={ar}
            onSave={(value) => saveCell.mutateAsync({ task_id: target.task_id, version: target.version, field: target.field, values: target.values, value })} />;
        }
        const src = r.sources?.[String(c.ord)];
        const href = src && text(r) ? siteMasterSourceHref(r.site_id, src) : null;
        return href
          ? <Link className="text-accentText hover:underline" to={href} data-testid={`site-hub-source-${r.site_code}-${c.ord}`}
              onClick={(e) => e.stopPropagation()}>{text(r)}</Link>
          : <>{text(r)}</>;
      },
    };
  })];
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
      {chosen.length > 0 && columns.length === 0 && <p className="text-sm text-mute" data-testid="site-hub-custom-empty">{t('siteHub.custom_empty')}</p>}
      <StandardTable<HubRow> screen="site-hub" testid="site-hub-table" cols={cols} rows={rows} rowId={(r) => r.site_id} rowTestId={(r) => `site-hub-row-${r.site_code}`}
        loading={sections.isLoading || rowsQ.isLoading} error={sections.isError || rowsQ.isError} onRetry={() => { void sections.refetch(); void rowsQ.refetch(); }}
        empty={t('siteHub.empty')} exportName="site-hub" noun="sites" total={rowsQ.data?.pages[0]?.filtered} query={q} onQuery={(v) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set('q', v); else n.delete('q'); return n; }, { replace: true })}
        hasMore={!!rowsQ.hasNextPage} onMore={() => void rowsQ.fetchNextPage()} loadingMore={rowsQ.isFetchingNextPage} onOpen={(r) => nav(siteHref(r.site_id))}
        views={<SavedViews<Record<string, unknown>> screen={projectId ? `site-hub:${projectId}` : 'site-hub'}
          value={{ scope: chosen.join(','), q, project_id: projectId ?? '', ...(tree ? { advanced: tree } : {}) }} empty={{ scope: '', q: '', project_id: projectId ?? '' }}
          onApply={(v) => {
            // a view saved in another project (or in the general perspective) is never applied here
            if (String(v.project_id ?? '') !== (projectId ?? '')) return;
            setSp((p) => { const n = new URLSearchParams(p); n.set('layout', 'hub'); n.set('scope', resolveSiteHubPersonalScope(String(v.scope ?? '').split(','), siteHubSubmenus(lists)).join(',')); n.set('q', String(v.q ?? '')); const a = encodeFilter(v.advanced as never); if (a) n.set('adv', a); else n.delete('adv'); return n; }, { replace: true });
          }} />}
        filter={<UnifiedFilter screen="site360-master" value={tree} onChange={(tr) => setSp((p) => { const n = new URLSearchParams(p); const a = encodeFilter(tr); if (a) n.set('adv', a); else n.delete('adv'); return n; }, { replace: true })} onClearAll={() => setSp((p) => { const n = new URLSearchParams(p); n.delete('adv'); n.delete('q'); return n; }, { replace: true })} />} />
    </div>
  );
}

/**
 * One inline edit of a task-backed Hub cell: shown only when the server says the caller holds the source (task)
 * permission; the save is the existing PATCH /tasks/{task_id} with If-Match, so the write lands in the original
 * task under its own rules and audit - never in a Hub copy. A refusal is shown, the value is not kept locally.
 */
function HubCellEdit({ row, ord, target, value, ar, onSave }: {
  row: HubRow; ord: number; target: HubCell; value: string; ar: boolean;
  onSave: (value: string | number | boolean | null) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const shown = draft ?? value;
  const commit = async (next: string) => {
    if (next === value) { setDraft(null); return; }
    setFailed(false);
    try {
      await onSave(target.input_type === 'number' ? (next === '' ? null : Number(next)) : target.input_type === 'boolean' ? next === 'true' : next);
      setDraft(null);
    } catch {
      setFailed(true);
      setDraft(null);
    }
  };
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const testid = `site-hub-edit-${row.site_code}-${ord}`;
  const cls = 'w-full min-w-24 rounded border border-line bg-card px-1 py-0.5 text-sm';
  return (
    <span className="block">
      {target.input_type === 'list' && target.options?.length ? (
        <Select aria-label={t('siteHub.edit')} data-testid={testid} onClick={stop} onKeyDown={stop} className={cls} value={shown}
          onChange={(e) => { setDraft(e.target.value); void commit(e.target.value); }}>
          <option value="" />
          {target.options.map((o) => <option key={o.value} value={o.value}>{ar && o.label_ar ? o.label_ar : o.label_en}</option>)}
        </Select>
      ) : target.input_type === 'boolean' ? (
        <Select aria-label={t('siteHub.edit')} data-testid={testid} onClick={stop} onKeyDown={stop} className={cls} value={shown}
          onChange={(e) => { setDraft(e.target.value); void commit(e.target.value); }}>
          <option value="" /><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option>
        </Select>
      ) : (
        <input aria-label={t('siteHub.edit')} data-testid={testid} onClick={stop} className={cls}
          type={target.input_type === 'date' ? 'date' : target.input_type === 'number' ? 'number' : 'text'}
          value={target.input_type === 'date' ? shown.slice(0, 10) : shown}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => void commit(e.target.value)}
          onKeyDown={(e) => { stop(e); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      )}
      {failed && <span role="alert" className="block text-xs text-lateInk" data-testid={`${testid}-failed`}>{t('siteHub.save_failed')}</span>}
    </span>
  );
}
