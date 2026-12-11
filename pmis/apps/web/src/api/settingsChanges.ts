import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** One row of GET /settings/changes (the server-side filtered recent-changes list). */
export interface RecentChange {
  id: number;
  at: string;
  actor: { id: string; display_name: string; employee_id: string | null } | null;
  action: string;
  setting: string;
  reason: string | null;
  before: unknown;
  after: unknown;
}

export interface RecentChangesParams { days?: number; excludeMine?: boolean; section?: string }

/** The settings home page's recent-changes list: the last `days` days, without my changes by default. */
export const useRecentChanges = (p: RecentChangesParams) =>
  useQuery({
    queryKey: ['settings-changes', p.days ?? 7, p.excludeMine ?? true, p.section ?? ''],
    queryFn: () =>
      api.get<{ days: number; exclude_mine: boolean; section: string | null; items: RecentChange[]; page: { limit: number; next_cursor: string | null } }>('/settings/changes', {
        query: { days: p.days ?? 7, exclude_mine: (p.excludeMine ?? true) ? 'true' : 'false', ...(p.section ? { section: p.section } : {}) },
      }),
  });
