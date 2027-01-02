import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { components } from '@/api/schema';

/** Site Master menus and the Master columns of each (contract 0.15.21, F15). */
type SiteMasterSections = components['schemas']['SiteMasterSections'];
export type SiteMasterMenuItem = components['schemas']['SiteMasterMenuItem'];
export type SiteMasterRows = components['schemas']['SiteMasterRows'];

/** Filters, sort and paging of the grid rows (contract 0.15.21, `GET /site-master/{menu}/rows`). Multi values are comma-separated. */
interface SiteMasterRowsQuery {
  /** Project perspective (slice 2b): one authorized project; absent is the authorized general (PMO) perspective.
   *  Part of the query object, so it is part of every rows cache key: switching project never shows another project's cached rows. */
  project_id?: string;
  /** W8 item 5 (0.15.64): the search box: one token = contains on code and name; a pasted list = exact Site ID or Site Owner ID */
  q?: string;
  site_code?: string;
  /** 0.15.31 (F3): the AND/OR filter tree as JSON, compiled by the server */
  filter?: string;
  region_id?: string;
  scenario?: string;
  /** the stored overall status (comma-separated); the API and the contract name it `status` (audit A finding 11: `overall_status` was ignored) */
  status?: string;
  /** 0.15.50: the filters of the Site Master list, with the same meaning as in GET /sites (stage, mine/late, workflow locks, data gaps) */
  stage_code?: string;
  bucket?: string;
  workflow_locks?: string;
  data_gaps?: string;
  /** the other filters the rows endpoint already takes (comma-separated) */
  sub_region?: string;
  phase?: string;
  batch?: string;
  delivery_model?: string;
  contractor?: string;
  milestone?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
}

export const useSiteMasterSections = (enabled = true) =>
  useQuery({ queryKey: ['site-master-sections'], queryFn: () => api.get<SiteMasterSections>('/site-master/sections'), enabled });

/** One page of a menu's rows with the Master values of its columns; the values are read from the set-based view, one query per page. */
/** Every row of the list for the Calendar and the Timeline: reads the pages one after the other (200 rows each, paging only) until `filtered` is reached. */
export const useSiteMasterRowsAll = (menu: string | undefined, query: SiteMasterRowsQuery) =>
  useQuery({
    queryKey: ['site-master-rows-all', menu, query],
    enabled: !!menu,
    queryFn: async () => {
      const first = await api.get<SiteMasterRows>(`/site-master/${menu}/rows`, { query: { ...query, offset: 0, limit: 200 } });
      const rows = [...first.rows];
      while (rows.length < first.filtered) {
        const next = await api.get<SiteMasterRows>(`/site-master/${menu}/rows`, { query: { ...query, offset: rows.length, limit: 200 } });
        if (!next.rows.length) break;
        rows.push(...next.rows);
      }
      return { ...first, rows, offset: 0, limit: rows.length };
    },
  });

export const useSiteMasterRows = (menu: string | undefined, query: SiteMasterRowsQuery) =>
  useQuery({
    queryKey: ['site-master-rows', menu, query],
    enabled: !!menu,
    queryFn: () => api.get<SiteMasterRows>(`/site-master/${menu}/rows`, { query: { ...query } }),
  });

/** The source of one Master cell (contract 0.15.35): kind, origin and the ids to open the source record. */
export type SiteMasterCellSource = components['schemas']['SiteMasterCellSource'];
type SiteMasterSiteSources = components['schemas']['SiteMasterSiteSources'];

/** Every Master cell of one site with its value and source (`GET /site-master/sites/{site_id}/sources`); asked per site when a cell is opened, cached. */
export const useSiteMasterSiteSources = (siteId: string | null | undefined, menu?: string, projectId?: string) =>
  useQuery({
    // the project perspective is in the key: sources cached in one project are never served in another
    queryKey: ['site-master-sources', siteId, menu ?? 'master', projectId ?? null],
    enabled: !!siteId,
    staleTime: 30_000,
    queryFn: () => api.get<SiteMasterSiteSources>(`/site-master/sites/${siteId}/sources`, {
      query: { ...(menu ? { menu } : {}), ...(projectId ? { project_id: projectId } : {}) },
    }),
  });

/** The source of one linked value in a rows page (the original record/task/site; see SiteMasterRows.sources). */
type SiteMasterRowSource = NonNullable<SiteMasterRows['rows'][number]['sources']>[string];

/**
 * The app route that opens the ORIGINAL source of a cell, or null when there is none to open. Strict by kind:
 * a register value opens only its own record, a task value only its own task, a site/custom value the site
 * (or the record that fed it). A hidden or broken relation, a missing id, a formula and a not-tracked column
 * open nothing - a broken relation is never redirected to another source.
 */
export function siteMasterSourceHref(siteId: string, c: SiteMasterCellSource | SiteMasterRowSource): string | null {
  if ('hidden' in c && c.hidden) return null;
  if ('broken' in c && c.broken) return null;
  switch (c.kind) {
    case 'register':
      return c.record_id && c.register_key ? `/registers/${c.register_key}?record=${c.record_id}` : null;
    case 'task':
    case 'milestone':
      return c.task_id ? `/sites/${siteId}?task=${c.task_id}&row=${c.task_id}` : null;
    case 'site':
      return 'fed_by' in c && c.fed_by ? `/registers/${c.fed_by.register_key}?record=${c.fed_by.record_id}` : `/sites/${siteId}`;
    case 'custom_field':
      return `/sites/${siteId}`;
    case 'derived':
      if (c.record_id && c.register_key) return `/registers/${c.register_key}?record=${c.record_id}`;
      return c.task_id ? `/sites/${siteId}?task=${c.task_id}&row=${c.task_id}` : null;
    default:
      return null;
  }
}

/** The Site Master menus a Master column may be in (the status columns are in every menu and cannot change). */
export const SITE_MASTER_MOVABLE_MENUS = ['design_acq', 'sow', 'cw', 'te', 'hoto', 'dismantle', 'om'] as const;

/** Replaces the menus of one Master column (`PATCH /site-master/columns/{ord}/sections`): System Admin, a reason, step-up. */
export const useSetSiteMasterColumnSections = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ord: number; sections: string[]; reason: string }) =>
      api.patch<unknown>(`/site-master/columns/${v.ord}/sections`, { body: { sections: v.sections, reason: v.reason } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['site-master-sections'] });
      void qc.invalidateQueries({ queryKey: ['site-master-rows'] });
    },
  });
};

/** One pending row of the Site Hub structure review queue (migration 9911, contract 0.15.12417). */
export type SiteHubStructureReviewItem = components['schemas']['SiteHubStructureReviewItem'];

/**
 * The pending structure review queue (`GET /site-master/structure-review`): non-matching Master
 * columns and orphan template assignments. Only a user who may edit the settings reads it; the
 * section hides itself when the call is refused.
 */
export const useSiteHubStructureReview = () =>
  useQuery({
    queryKey: ['site-hub-structure-review'],
    queryFn: () => api.get<{ items: SiteHubStructureReviewItem[] }>('/site-master/structure-review'),
    retry: false,
  });

/**
 * Decides one queue row (`POST /site-master/structure-review/{id}/decision`): accept_system
 * returns the column to the system definition, keep_review leaves it in review. A note is
 * mandatory; no value or assignment is deleted and nothing is regenerated.
 */
export const useDecideSiteHubStructureReview = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; decision: 'accept_system' | 'keep_review'; note: string }) =>
      api.post<unknown>(`/site-master/structure-review/${v.id}/decision`, { body: { decision: v.decision, note: v.note } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['site-hub-structure-review'] });
      void qc.invalidateQueries({ queryKey: ['site-master-sections'] });
    },
  });
};

/** The rows of a menu, page after page (200 at a time, the API maximum): each page is one query on the set-based view. */
export const useSiteMasterRowsPaged = (menu: string | undefined, query: Omit<SiteMasterRowsQuery, 'offset'>) => {
  const limit = 200;
  return useInfiniteQuery({
    queryKey: ['site-master-rows-paged', menu, query],
    enabled: !!menu,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.get<SiteMasterRows>(`/site-master/${menu}/rows`, { query: { ...query, offset: pageParam, limit } }),
    getNextPageParam: (last) => (last.offset + last.limit < last.filtered ? last.offset + last.limit : undefined),
  });
};

/** One cell edit: the task, its version (If-Match), the field (a date key or a key of the task values) and the new value (an empty text or null clears it). */
export interface SiteMasterCellSave { task_id: string; version: number; field?: 'planned_date' | 'actual_date' | 'actual_start'; values?: string; value: string | number | boolean | null }

/** The one save path of a cell, `PATCH /tasks/{task_id}` with If-Match: used by the single inline edit and, once per site, by the bulk edit (0.15.50). */
export const saveSiteMasterCell = (v: SiteMasterCellSave) => {
  const body = v.field
    ? { [v.field]: v.value === '' || v.value === null ? null : v.value }
    : { values: { [v.values ?? '']: v.value === '' || v.value === null ? null : v.value } };
  return api.patch<unknown>(`/tasks/${v.task_id}`, { body, version: v.version });
};

/** Saves an inline edit of a task-backed cell through the task entry (`PATCH /tasks/{task_id}`, If-Match the task version): the L1 rules, gates and audit of the task screen apply. */
export const useSaveSiteMasterCell = (menu: string | undefined, query: Omit<SiteMasterRowsQuery, 'offset'>) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: saveSiteMasterCell,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['site-master-rows-paged', menu, query] });
      void qc.invalidateQueries({ queryKey: ['site-master-rows', menu] });
    },
  });
};

/** After a bulk edit: the rows of the menu are read again once (not once per saved cell), so the affected rows show their new values and versions. */
export const useRefreshSiteMasterRows = (menu: string | undefined) => {
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: ['site-master-rows-paged', menu] }),
    qc.invalidateQueries({ queryKey: ['site-master-rows', menu] }),
  ]);
};
