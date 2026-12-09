import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** AH-52 (migration 8031): the video meeting link. Off by default, https only, System Admin only. */
export type VideoLink = { enabled: boolean; url: string; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null };

export const useVideoLinkSetting = () => useQuery({ queryKey: ['videoLinkSetting'], queryFn: () => api.get<VideoLink>('/settings/video-link') });
export function useSetVideoLink() {
  const qc = useQueryClient();
  return useMutation<VideoLink, ApiError, { version: number; body: { enabled: boolean; url: string; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/video-link', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['videoLinkSetting'] }); void qc.invalidateQueries({ queryKey: ['meetingVideoLink'] }); },
  });
}
/** The link of one meeting record: null while the setting is off. */
export const useMeetingVideoLink = (id: string | undefined) => useQuery({ queryKey: ['meetingVideoLink', id], enabled: !!id, queryFn: () => api.get<{ url: string | null }>(`/meetings/${id}/video-link`).then((r) => r.url) });
