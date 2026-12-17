import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './client';

/** Global search (contract 0.15.19, plan F4). Read only; the server applies visibility per group. */
export type SearchType = 'sites' | 'registers' | 'documents' | 'meetings' | 'people' | 'contractors' | 'tasks' | 'warehouse_items' | 'snags' | 'risks' | 'issues' | 'invoices' | 'linked' | 'knowledge' | 'comments';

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

interface SearchGroup {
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
  /** L-A3: the one record the text names exactly (a Site ID or a document number), else null. */
  direct?: { title: string; href: string } | null;
}

export interface SiteIdLookup {
  found: { id: string; site_code: string; name: string; region_id: number; href: string }[];
  not_found: string[];
}

export const SEARCH_GROUP_ORDER: SearchType[] = ['sites', 'registers', 'documents', 'meetings', 'people', 'contractors', 'tasks', 'warehouse_items', 'snags', 'risks', 'issues', 'invoices', 'linked', 'knowledge', 'comments'];

/** The global search for one text (2 to 100 characters). */
export const useGlobalSearch = (q: string, scope?: SearchScope | null) =>
  useQuery({
    queryKey: ['global-search', q, scope?.types?.join(',') ?? '', scope?.register ?? ''],
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
    // The signal aborts the stale search on the network when a newer term supersedes it (only the last term's answer is used).
    queryFn: ({ signal }) => api.get<SearchResponse>('/search', {
      query: { q, limit: scope ? 10 : 5, ...(scope?.types ? { types: scope.types.join(',') } : {}), ...(scope?.register ? { register: scope.register } : {}) }, signal,
    }),
  });

/** L-A3: what a prefix in the search box limits the search to: one group (`snags: leak`) or one register (`in:procurement cable`). */
export interface SearchScope { types?: SearchType[]; register?: string }

/** Reads the scope prefix of a search text. Without a known prefix the whole text is the query and there is no scope. */
export function parseSearchScope(text: string): { scope: SearchScope | null; text: string } {
  const m = /^([A-Za-z_]{2,20}):\s*(.*)$/s.exec(text.trim());
  if (!m) return { scope: null, text: text.trim() };
  const head = m[1].toLowerCase();
  const rest = m[2].trim();
  if (head === 'in') {
    const r = /^([a-z][a-z0-9_]{0,63})\s+(.*)$/s.exec(rest);
    if (r) return { scope: { types: ['registers', 'linked'], register: r[1] }, text: r[2].trim() };
    return { scope: null, text: text.trim() };
  }
  const type = (SEARCH_GROUP_ORDER as string[]).includes(head) ? (head as SearchType) : null;
  return type ? { scope: { types: [type] }, text: rest } : { scope: null, text: text.trim() };
}

/** Many Site IDs at once. The key is the joined list, so the same paste is answered from the cache. */
export const useSiteIdLookup = (ids: string[]) =>
  useQuery({
    queryKey: ['site-id-lookup', ids.join(',')],
    enabled: ids.length > 0,
    queryFn: ({ signal }) => api.post<SiteIdLookup>('/search/site-ids', { body: { ids }, signal }),
  });
