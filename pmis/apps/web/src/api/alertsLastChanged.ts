import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export interface LastChangedItem { key: string; at: string; by: { id: string; display_name: string } | null; reason: string | null }

/** R12 (contract 0.15.1572): who last changed each alert setting, read from the audit log. System Admin only; others get an error and the line stays hidden. */
export const useAlertsLastChanged = () => useQuery({
  queryKey: ['alerts-last-changed'],
  queryFn: () => api.get<{ items: LastChangedItem[] }>('/settings/alerts-last-changed').then((r) => r.items),
  retry: false,
});
