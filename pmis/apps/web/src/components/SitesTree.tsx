import { useQueries } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useRegions, useSites, type SiteFilters } from '@/api/sites';
import type { SiteTasks } from '@/api/types';
import { useUiFeatures } from '@/api/uiFeatures';
import { fmtDate } from '@/lib/time';
import { EmptyState, ErrorState, LoadingSkeleton } from './States';
import { TreeGrid, type TreeNode } from './TreeGrid';

const KEY = 'pmis.tree.sites';
const load = (): string[] | null => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null; } catch { return null; } };

/** V-2: Sites as a tree, region then site then its tasks. The same filters and rows as the list (GET /sites) and the site's own tasks (GET /sites/{id}/tasks), so scope and row security are theirs. Read only. The open state is kept on this device. */
export function SitesTree({ filters }: { filters: SiteFilters }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const ui = useUiFeatures();
  const regions = useRegions();
  const sites = useSites(filters);
  const rows = useMemo(() => sites.data?.pages.flatMap((p) => p.items) ?? [], [sites.data]);
  const [saved, setSaved] = useState<string[] | null>(load);
  const withTasks = ui.tree_grid?.tasks !== false;
  const open = useMemo(() => new Set(saved ?? (ui.tree_grid?.expand === 'none' ? [] : (regions.data ?? []).map((r) => `r:${String(r.id)}`))), [saved, ui.tree_grid?.expand, regions.data]);
  const onToggle = useCallback((id: string, on: boolean) => setSaved((p) => {
    const base = new Set(p ?? (ui.tree_grid?.expand === 'none' ? [] : (regions.data ?? []).map((r) => `r:${String(r.id)}`)));
    if (on) base.add(id); else base.delete(id);
    const next = [...base]; try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  }), [ui.tree_grid?.expand, regions.data]);
  const openSites = useMemo(() => (withTasks ? rows.filter((r) => open.has(`s:${r.id}`)).map((r) => r.id) : []), [withTasks, rows, open]);
  const taskQs = useQueries({ queries: openSites.map((id) => ({ queryKey: ['site-tasks', id, '', '', ''], queryFn: () => api.get<SiteTasks>(`/sites/${id}/tasks`, { query: { stream: '', view: '' } }) })) });
  const tasksOf = useMemo(() => { const m = new Map<string, (typeof taskQs)[number]>(); openSites.forEach((id, i) => m.set(id, taskQs[i])); return m; }, [openSites, taskQs]);
  const nm = (en: string, a?: string | null) => (ar && a) || en;
  const nodes: TreeNode[] = useMemo(() => {
    const byRegion = new Map<number, typeof rows>();
    for (const r of rows) byRegion.set(r.region_id, [...(byRegion.get(r.region_id) ?? []), r]);
    return (regions.data ?? []).filter((g) => byRegion.has(g.id)).map((g) => ({
      id: `r:${String(g.id)}`, label: nm(g.name_en, g.name_ar), meta: t('treeGrid.sites', { count: byRegion.get(g.id)!.length }),
      children: byRegion.get(g.id)!.map((s): TreeNode => {
        const q = tasksOf.get(s.id);
        const tasks = q?.data?.stages.flatMap((st) => st.tasks) ?? [];
        return {
          id: `s:${s.id}`, label: `${s.site_code} ${nm(s.name, s.name_ar)}`, href: `/sites/${s.id}`, lazy: withTasks,
          meta: (s.late_task_count ?? 0) > 0 ? t('siteSummary.late', { n: s.late_task_count }) : s.current_milestone ?? undefined,
          children: !withTasks ? undefined : q?.isLoading ? [{ id: `l:${s.id}`, label: t('treeGrid.loading') }] : q && !tasks.length ? [{ id: `n:${s.id}`, label: t('treeGrid.no_tasks') }]
            : tasks.map((k) => ({ id: `t:${k.id}`, label: `${k.task_code} ${nm(k.name_en, k.name_ar)}`, meta: <>{t(`taskState.${k.state}`)}{k.planned_date ? <> · <span className="tnum" dir="ltr">{fmtDate(k.planned_date, i18n.language)}</span></> : null}</> })),
        };
      }),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, regions.data, tasksOf, withTasks, t, ar]);
  if (sites.isError || regions.isError) return <ErrorState onRetry={() => { void sites.refetch(); void regions.refetch(); }} testid="sites-tree-error" />;
  if (sites.isLoading || regions.isLoading) return <LoadingSkeleton testid="sites-tree-loading" />;
  if (!rows.length) return <EmptyState testid="sites-tree-empty" title={t('sites.empty')} />;
  return (
    <div className="space-y-2">
      <TreeGrid testid="sites-tree" label={t('treeGrid.tree')} nodes={nodes} open={open} onToggle={onToggle} />
      {sites.hasNextPage && <button type="button" className="btn" data-testid="sites-tree-more" disabled={sites.isFetchingNextPage} onClick={() => void sites.fetchNextPage()}>{t('siteMaster.more')}</button>}
    </div>
  );
}
