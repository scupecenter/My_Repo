import { keepPreviousData, useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from './client';
import type { Page } from './types';

/** The server's largest page (parseLimit). A list asks for this many rows at a time and loads the next page on request. */
export const PAGE_MAX = 200;

/**
 * One list read with the server's keyset cursor (`page.next_cursor`), the same pattern as the register, site and media lists.
 * `data` stays a flat array so a screen that read the old single page keeps working; `hasMore`, `loadMore` and `total` feed <LoadMore />.
 * `total` is the server's count when it sends one (announcements do), else undefined.
 */
export function useCursorList<T, P extends Page<T> = Page<T>>(queryKey: QueryKey, path: string, query: Record<string, string | number | boolean | undefined>, opts: { enabled?: boolean; keepPrevious?: boolean } = {}) {
  const q = useInfiniteQuery({
    queryKey,
    enabled: opts.enabled,
    ...(opts.keepPrevious ? { placeholderData: keepPreviousData } : {}),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.get<P>(path, { query: { ...query, limit: PAGE_MAX, ...(pageParam ? { cursor: pageParam } : {}) } }),
    getNextPageParam: (last) => last.page.next_cursor ?? undefined,
  });
  const data = useMemo(() => q.data?.pages.flatMap((p) => p.items), [q.data]);
  /** The newest page: a counted list (CountedPage) reads its counts and search echo from it. */
  const last = q.data?.pages[q.data.pages.length - 1] as P | undefined;
  const total = last?.page.total;
  return {
    data, total, last, isSuccess: q.isSuccess, isLoading: q.isLoading, isError: q.isError, error: q.error, refetch: q.refetch,
    hasMore: !!q.hasNextPage, loadMore: () => void q.fetchNextPage(), loadingMore: q.isFetchingNextPage, loadError: q.isFetchNextPageError,
  };
}
export type CursorList<T> = ReturnType<typeof useCursorList<T>>;
