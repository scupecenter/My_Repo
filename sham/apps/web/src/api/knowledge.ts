import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** FT2-16 (contract 0.15.8603): the knowledge base, the lessons of the project. Read only; the server applies the module right and the regions. */
export type KnowledgeLessons = components['schemas']['KnowledgeLessons'];
export type Lesson = KnowledgeLessons['items'][number];

export const useKnowledgeLessons = (f: { q: string; category: string; siteId?: string }) =>
  useInfiniteQuery({
    queryKey: ['knowledge', 'lessons', f.q, f.category, f.siteId ?? ''],
    initialPageParam: 0,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => api.get<KnowledgeLessons>('/knowledge/lessons', { query: { q: f.q || undefined, category: f.category || undefined, site_id: f.siteId || undefined, offset: pageParam } }),
    getNextPageParam: (last) => (last.truncated ? (last.offset ?? 0) + last.items.length : undefined),
  });
