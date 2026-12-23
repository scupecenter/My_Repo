import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { AnyStateKind } from '../lib/stateKind';

export type StateKindColours = Record<AnyStateKind, string | null>;

type StateKindColoursResponse = {
  colours: StateKindColours;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
};

export function useStateKindColours() {
  return useQuery({
    queryKey: ['settings', 'state-kind-colours'],
    queryFn: () => api.get<StateKindColoursResponse>('/settings/state-kind-colours'),
    staleTime: 60_000,
  });
}

export function useSaveStateKindColours() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { colours: Partial<StateKindColours>; reason: string; version: number }) => {
      return api.put<StateKindColoursResponse>('/settings/state-kind-colours', { body: input, version: input.version });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings', 'state-kind-colours'] });
    },
  });
}
