import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from './client';

/** Global search (contract 0.15.19, plan F4). Read only; the server applies visibility per group. */
export type SearchType = 'sites' | 'registers' | 'documents' | 'meetings' | 'people' | 'contractors' | 'tasks' | 'warehouse_items' | 'snags' | 'risks' | 'issues' | 'invoices' | 'linked' | 'knowledge' | 'wiki';

export interface SearchHit {
  id: string;
  title: string;
  subtitle: string | null;
  region_id: number | null;
  href: string;
  /** [start, end) offsets into `title` (UTF-16 code units) to highlight. */
  match_ranges: [number, number][];
  /** Documents group: the text around the match inside the file contents; null when the file matched by name (contract 0.15.155). */
  snippet?: string | null;
}

export interface SearchGroup {
  type: SearchType;
  total: number;
  truncated: boolean;
  /** 0.15.865 (N-090): the items are the typo-tolerant match, not an exact one. */
  fuzzy: boolean;
  items: SearchHit[];
}

export interface SearchResponse {
  q: string;
  groups: SearchGroup[];
  /** 0.15.8602 (FT2-15): the page size of Settings > Data > System values > Unified query. */
  page_size?: number;
  offset?: number;
  show_snippets?: boolean;
}

export interface SiteIdLookup {
  found: { id: string; site_code: string; name: string; region_id: number; href: string }[];
  not_found: string[];
}

export const SEARCH_GROUP_ORDER: SearchType[] = ['sites', 'registers', 'documents', 'meetings', 'people', 'contractors', 'tasks', 'warehouse_items', 'snags', 'risks', 'issues', 'invoices', 'linked', 'knowledge', 'wiki'];

/** The global search for one text (2 to 100 characters). */
export const useGlobalSearch = (q: string) =>
  useQuery({
    queryKey: ['global-search', q],
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
    // The signal aborts the stale search on the network when a newer term supersedes it (only the last term's answer is used).
    queryFn: ({ signal }) => api.get<SearchResponse>('/search', { query: { q, limit: 5 }, signal }),
  });

/** Many Site IDs at once. The key is the joined list, so the same paste is answered from the cache. */
export const useSiteIdLookup = (ids: string[]) =>
  useQuery({
    queryKey: ['site-id-lookup', ids.join(',')],
    enabled: ids.length > 0,
    queryFn: ({ signal }) => api.post<SiteIdLookup>('/search/site-ids', { body: { ids }, signal }),
  });

/** FT2-15: the unified query. Every group with a few hits each (the overview), optionally for one region. */
export const useUnifiedOverview = (q: string, region: string) =>
  useQuery({
    queryKey: ['unified-query', 'overview', q, region],
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api.get<SearchResponse>('/search', { query: { q, limit: 5, region_id: region || undefined }, signal }),
  });

/** FT2-15: all the hits of one group, a page after the other (the server `page_size` decides how many; the first page asks for 25). */
export const useUnifiedGroup = (q: string, type: SearchType | '', region: string, pageSize: number) =>
  useInfiniteQuery({
    queryKey: ['unified-query', 'group', q, type, region, pageSize],
    enabled: q.length >= 2 && type !== '',
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api.get<SearchResponse>('/search', { query: { q, types: type, limit: pageSize, offset: pageParam, region_id: region || undefined }, signal }),
    getNextPageParam: (last) => {
      const g = last.groups[0];
      return g && g.truncated ? (last.offset ?? 0) + g.items.length : undefined;
    },
  });
