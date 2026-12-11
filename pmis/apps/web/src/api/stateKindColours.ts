import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { AnyStateKind } from '../lib/stateKind';

export type StateKindColours = Record<AnyStateKind, string | null>;

export type StateKindColoursResponse = {
  colours: StateKindColours;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
};

export function useStateKindColours() {
  return useQuery({
    queryKey: ['settings', 'state-kind-colours'],
    queryFn: async () => (await api.get('/settings/state-kind-colours')).data as StateKindColoursResponse,
    staleTime: 60_000,
  });
}

export function useSaveStateKindColours() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { colours: Partial<StateKindColours>; reason: string; version: number }) => {
      const res = await api.put('/settings/state-kind-colours', input);
      return res.data as StateKindColoursResponse;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings', 'state-kind-colours'] });
    },
  });
}
