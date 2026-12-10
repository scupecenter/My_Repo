import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** FT-37 (contract 0.15.8075): the whiteboard — a personal visual canvas. Everything here is the caller's own. */
export type Whiteboard = components['schemas']['Whiteboard'];
export type WhiteboardElement = components['schemas']['WhiteboardElement'];
export type WhiteboardSettings = components['schemas']['WhiteboardSettings'];

export const useWhiteboards = (enabled = true) =>
  useQuery({ queryKey: ['whiteboards'], enabled, retry: false, staleTime: 15_000, queryFn: () => api.get<{ items: Whiteboard[]; enabled: boolean }>('/whiteboards') });

export const useWhiteboardSettings = (enabled = true) =>
  useQuery({ queryKey: ['whiteboard-settings'], enabled, retry: false, staleTime: 15_000, queryFn: () => api.get<WhiteboardSettings>('/whiteboards/settings') });

export function useWhiteboardOps() {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: ['whiteboards'] });
  return {
    save: useMutation<Whiteboard, ApiError, { id?: string | null; title: string; doc: { elements: WhiteboardElement[] } }>({ mutationFn: (body) => api.post('/whiteboards', { body }), onSuccess: settle }),
    archive: useMutation<Whiteboard, ApiError, string>({ mutationFn: (id) => api.post(`/whiteboards/${id}/archive`), onSuccess: settle }),
  };
}

export function useSetWhiteboardEnabled() {
  const qc = useQueryClient();
  return useMutation<WhiteboardSettings, ApiError, { enabled: boolean; reason: string; version: number }>({
    mutationFn: ({ enabled, reason, version }) => api.put('/whiteboards/settings', { body: { enabled, reason }, headers: { 'If-Match': `"${version}"` } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['whiteboard-settings'] });
      void qc.invalidateQueries({ queryKey: ['whiteboards'] });
    },
  });
}
