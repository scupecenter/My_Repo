import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { Whiteboard, WhiteboardNote, WhiteboardSettings } from './types';

/** 0.15.8043 (migration 8043, N-096): whiteboards of sticky notes and mind-map branches, and their settings. */
export const useWhiteboardSettings = () => useQuery({ queryKey: ['whiteboard-settings'], queryFn: () => api.get<WhiteboardSettings>('/settings/whiteboard'), staleTime: 60_000 });
export const useSetWhiteboardSettings = () => {
  const qc = useQueryClient();
  return useMutation<WhiteboardSettings, ApiError, { version: number; enabled: boolean; max_notes: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/whiteboard', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['whiteboard-settings'] }),
  });
};
export const useWhiteboards = () => useQuery({ queryKey: ['whiteboards'], queryFn: () => api.get<{ items: Whiteboard[] }>('/whiteboards').then((r) => r.items) });
export const useWhiteboard = (id: string | undefined) => useQuery({ queryKey: ['whiteboard', id], enabled: !!id, queryFn: () => api.get<Whiteboard>(`/whiteboards/${id}`) });

const useWbMutation = <V, R = unknown>(fn: (v: V) => Promise<R>) => {
  const qc = useQueryClient();
  return useMutation<R, ApiError, V>({ mutationFn: fn, onSettled: () => { void qc.invalidateQueries({ queryKey: ['whiteboards'] }); void qc.invalidateQueries({ queryKey: ['whiteboard'] }); } });
};
export type NoteInput = { body: string; color: WhiteboardNote['color']; x: number; y: number; parent_id: string | null };
export const useCreateWhiteboard = () => useWbMutation((title: string) => api.post<Whiteboard>('/whiteboards', { body: { title } }));
export const useRenameWhiteboard = () => useWbMutation((b: { id: string; title: string; version: number }) => api.put<Whiteboard>(`/whiteboards/${b.id}`, { body: { title: b.title, version: b.version } }));
export const useHideWhiteboard = () => useWbMutation((id: string) => api.post(`/whiteboards/${id}/hide`, { body: {} }));
export const useAddNote = () => useWbMutation((b: NoteInput & { board_id: string }) => { const { board_id, ...body } = b; return api.post<WhiteboardNote>(`/whiteboards/${board_id}/notes`, { body }); });
export const useUpdateNote = () => useWbMutation((b: NoteInput & { id: string; version: number }) => { const { id, ...body } = b; return api.patch<WhiteboardNote>(`/whiteboard-notes/${id}`, { body }); });
export const useHideNote = () => useWbMutation((id: string) => api.post(`/whiteboard-notes/${id}/hide`, { body: {} }));
