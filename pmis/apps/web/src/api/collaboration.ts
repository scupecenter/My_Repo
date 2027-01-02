import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** Collaboration lane (migration 8060): mind maps, video comments and the six feature switches. */
type S = components['schemas'];
export type CollaborationSetting = S['CollaborationSetting'];
export type Canvas = S['Canvas'];
export type CanvasInput = S['CanvasInput'];
export type VideoComment = S['VideoComment'];
export type VideoCommentInput = S['VideoCommentInput'];

export type MindNode = { id: string; text: string; parent_id: string | null; collapsed?: boolean };
export type MindDocument = { nodes: MindNode[]; edges: { from: string; to: string }[] };

export const useCollaborationSettings = () =>
  useQuery({ queryKey: ['collab-settings'], queryFn: () => api.get<{ items: CollaborationSetting[] }>('/collaboration/settings') });

export const useSetCollaborationSetting = () => {
  const qc = useQueryClient();
  return useMutation<CollaborationSetting, ApiError, { key: CollaborationSetting['key']; enabled: boolean; reason: string }>({
    mutationFn: ({ key, ...body }) => api.put(`/collaboration/settings/${key}`, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-settings'] }),
  });
};

export const useCanvases = () =>
  useQuery({ queryKey: ['collab-canvas'], queryFn: () => api.get<{ items: Canvas[] }>('/collaboration/canvas') });

/** Create (no id) or save (id plus the version read, sent as If-Match). */
export function useCanvasOps() {
  const qc = useQueryClient();
  const opts = { onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-canvas'] }) };
  return {
    create: useMutation<Canvas, ApiError, CanvasInput>({ mutationFn: (body) => api.post('/collaboration/canvas', { body }), ...opts }),
    save: useMutation<Canvas, ApiError, { id: string; version: number; body: CanvasInput }>({
      mutationFn: ({ id, version, body }) => api.put(`/collaboration/canvas/${id}`, { version, body }), ...opts }),
    remove: useMutation<unknown, ApiError, { id: string; reason: string }>({
      mutationFn: ({ id, reason }) => api.del(`/collaboration/canvas/${id}`, { body: { reason } }), ...opts }),
  };
}

export const useVideoComments = (mediaRef: string) =>
  useQuery({ queryKey: ['collab-video', mediaRef], enabled: mediaRef.trim().length > 0,
    queryFn: () => api.get<{ items: VideoComment[] }>('/collaboration/video-comments', { query: { media_ref: mediaRef } }) });

export function useVideoCommentOps() {
  const qc = useQueryClient();
  const opts = { onSettled: () => void qc.invalidateQueries({ queryKey: ['collab-video'] }) };
  return {
    create: useMutation<VideoComment, ApiError, VideoCommentInput>({ mutationFn: (body) => api.post('/collaboration/video-comments', { body }), ...opts }),
    resolve: useMutation<VideoComment, ApiError, { id: string; resolved: boolean; reason: string }>({
      mutationFn: ({ id, ...body }) => api.post(`/collaboration/video-comments/${id}/resolve`, { body }), ...opts }),
  };
}
