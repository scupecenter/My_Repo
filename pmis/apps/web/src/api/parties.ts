import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { components } from '@/api/schema';

type S = components['schemas'];

export type PartyPickerItem = S['PartyPickerItem'];

/** U-21 (contract 0.15.4033): one picker over people and companies. Needs a search text of 2+ characters; a kind the caller may not read is left out of the answer. */
export const usePartyPicker = (q: string, kinds?: 'person' | 'company') =>
  useQuery({
    queryKey: ['parties-picker', q.trim(), kinds ?? 'both'],
    enabled: q.trim().length >= 2,
    queryFn: () => api.get<{ items: PartyPickerItem[]; kinds: string[] }>('/parties/picker', { query: kinds ? { q: q.trim(), kinds } : { q: q.trim() } }).then((r) => r.items),
  });
